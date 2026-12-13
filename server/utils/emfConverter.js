import { spawn, execSync } from 'child_process';
import path from 'path';
import { promises as fs } from 'fs';
import os from 'os';
import zlib from 'zlib';

// Precomputed CRC32 table for pure-JS PNG chunk encoding (zero external dependencies)
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encodes an uncompressed 24-bit or 32-bit Windows DIB (BITMAPINFOHEADER + pixel bits)
 * directly to a valid PNG Buffer using Node's built-in zlib.
 * Returns null if the DIB format is compressed or unsupported so caller can fall back to BMP.
 */
export function encodeUncompressedDibToPng(bmi, bits) {
    if (!Buffer.isBuffer(bmi) || !Buffer.isBuffer(bits) || bmi.length < 40) return null;
    const headerSize = bmi.readUInt32LE(0);
    if (headerSize < 40) return null;

    const width = bmi.readInt32LE(4);
    const rawHeight = bmi.readInt32LE(8);
    const planes = bmi.readUInt16LE(12);
    const bpp = bmi.readUInt16LE(14);
    const compression = bmi.readUInt32LE(16);

    if (planes !== 1 || width <= 0 || rawHeight === 0 || width > 8192 || Math.abs(rawHeight) > 8192) {
        return null;
    }
    // Support BI_RGB (0) for 24/32bpp; BI_BITFIELDS (3) only for standard 32bpp BGRA
    if (!((compression === 0 && (bpp === 24 || bpp === 32)) || (compression === 3 && bpp === 32))) {
        return null;
    }

    const height = Math.abs(rawHeight);
    const topDown = rawHeight < 0;
    const bytesPerPixel = bpp / 8;
    const srcStride = Math.floor((width * bpp + 31) / 32) * 4;
    if (srcStride * height > bits.length) return null;

    // For 32bpp DIBs in EMF, check whether alpha bytes are actually populated (some GDI DIBs set alpha=0 everywhere)
    let hasNonZeroAlpha = false;
    if (bpp === 32) {
        for (let y = 0; y < height && !hasNonZeroAlpha; y++) {
            const rowOff = y * srcStride;
            for (let x = 0; x < width; x++) {
                if (bits[rowOff + x * 4 + 3] !== 0) {
                    hasNonZeroAlpha = true;
                    break;
                }
            }
        }
    }

    const colorType = bpp === 32 && hasNonZeroAlpha ? 6 : 2; // 6 = RGBA, 2 = RGB
    const dstChannels = colorType === 6 ? 4 : 3;
    const dstRowBytes = width * dstChannels;
    const rawScanlines = Buffer.alloc((dstRowBytes + 1) * height);

    for (let y = 0; y < height; y++) {
        const srcY = topDown ? y : (height - 1 - y);
        const srcRowOff = srcY * srcStride;
        const dstRowOff = y * (dstRowBytes + 1);
        rawScanlines[dstRowOff] = 0; // filter type 0 (None)

        if (dstChannels === 4) {
            for (let x = 0; x < width; x++) {
                const s = srcRowOff + x * 4;
                const d = dstRowOff + 1 + x * 4;
                rawScanlines[d] = bits[s + 2];     // R
                rawScanlines[d + 1] = bits[s + 1]; // G
                rawScanlines[d + 2] = bits[s];     // B
                rawScanlines[d + 3] = bits[s + 3]; // A
            }
        } else {
            for (let x = 0; x < width; x++) {
                const s = srcRowOff + x * bytesPerPixel;
                const d = dstRowOff + 1 + x * 3;
                rawScanlines[d] = bits[s + 2];     // R
                rawScanlines[d + 1] = bits[s + 1]; // G
                rawScanlines[d + 2] = bits[s];     // B
            }
        }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = colorType;
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace

    const idatData = zlib.deflateSync(rawScanlines, { level: 6 });
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([
        pngSig,
        makePngChunk('IHDR', ihdr),
        makePngChunk('IDAT', idatData),
        makePngChunk('IEND', Buffer.alloc(0))
    ]);
}

/**
 * Checks if a command exists in the system path (Linux/macOS)
 */
const commandExists = (cmd) => {
    try {
        execSync(`which ${cmd}`, { stdio: 'ignore' });
        return true;
    } catch (e) {
        return false;
    }
};

/**
 * Pure-JS embedded raster extractor for Excel EMF/WMF metafiles (zero Railway sidecar needed).
 * Extracts embedded PNG, JPEG, or Windows DIB bitmaps directly from EMF/WMF records.
 */
export function extractEmbeddedRasterFromMetafile(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 32) return null;

    // 1. Scan for embedded PNG stream (89 50 4E 47 0D 0A 1A 0A ... IEND AE 42 60 82)
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pngIdx = buffer.indexOf(pngSig);
    if (pngIdx !== -1) {
        const iendSig = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
        const endIdx = buffer.indexOf(iendSig, pngIdx + 8);
        if (endIdx !== -1) {
            return { ext: '.png', data: buffer.subarray(pngIdx, endIdx + 8) };
        }
    }

    // 2. Scan for embedded JPEG stream (FF D8 FF ... FF D9)
    const jpgSig = Buffer.from([0xff, 0xd8, 0xff]);
    const jpgIdx = buffer.indexOf(jpgSig);
    if (jpgIdx !== -1) {
        const eoiSig = Buffer.from([0xff, 0xd9]);
        const endIdx = buffer.lastIndexOf(eoiSig);
        if (endIdx > jpgIdx + 16) {
            return { ext: '.jpg', data: buffer.subarray(jpgIdx, endIdx + 2) };
        }
    }

    // 3. Parse EMF EMR_STRETCHDIBITS (0x51) or EMR_BITBLT (0x4C) DIB payload into a BMP buffer
    if (buffer.readUInt32LE(0) === 1 && buffer.length > 88) {
        let offset = buffer.readUInt32LE(4); // header nSize
        while (offset + 8 <= buffer.length) {
            const recType = buffer.readUInt32LE(offset);
            const recSize = buffer.readUInt32LE(offset + 4);
            if (recSize < 8 || offset + recSize > buffer.length) break;
            if (recType === 81 && recSize >= 80) { // EMR_STRETCHDIBITS
                const offBmi = buffer.readUInt32LE(offset + 48);
                const cbBmi = buffer.readUInt32LE(offset + 52);
                const offBits = buffer.readUInt32LE(offset + 56);
                const cbBits = buffer.readUInt32LE(offset + 60);
                if (cbBmi >= 40 && cbBits > 0 && offBmi + cbBmi <= recSize && offBits + cbBits <= recSize) {
                    const bmi = buffer.subarray(offset + offBmi, offset + offBmi + cbBmi);
                    const bits = buffer.subarray(offset + offBits, offset + offBits + cbBits);
                    const pngBuf = encodeUncompressedDibToPng(bmi, bits);
                    if (pngBuf) {
                        return { ext: '.png', data: pngBuf };
                    }
                    const fileHeader = Buffer.alloc(14);
                    fileHeader.write('BM', 0, 'ascii');
                    fileHeader.writeUInt32LE(14 + cbBmi + cbBits, 2);
                    fileHeader.writeUInt32LE(14 + cbBmi, 10);
                    return { ext: '.bmp', data: Buffer.concat([fileHeader, bmi, bits]) };
                }
            } else if (recType === 76 && recSize >= 100) { // EMR_BITBLT
                const offBmi = buffer.readUInt32LE(offset + 84);
                const cbBmi = buffer.readUInt32LE(offset + 88);
                const offBits = buffer.readUInt32LE(offset + 92);
                const cbBits = buffer.readUInt32LE(offset + 96);
                if (cbBmi >= 40 && cbBits > 0 && offBmi + cbBmi <= recSize && offBits + cbBits <= recSize) {
                    const bmi = buffer.subarray(offset + offBmi, offset + offBmi + cbBmi);
                    const bits = buffer.subarray(offset + offBits, offset + offBits + cbBits);
                    const pngBuf = encodeUncompressedDibToPng(bmi, bits);
                    if (pngBuf) {
                        return { ext: '.png', data: pngBuf };
                    }
                    const fileHeader = Buffer.alloc(14);
                    fileHeader.write('BM', 0, 'ascii');
                    fileHeader.writeUInt32LE(14 + cbBmi + cbBits, 2);
                    fileHeader.writeUInt32LE(14 + cbBmi, 10);
                    return { ext: '.bmp', data: Buffer.concat([fileHeader, bmi, bits]) };
                }
            }
            if (recType === 14) break; // EMR_EOF
            offset += recSize;
        }
    }
    return null;
}

/**
 * Converts EMF/WMF files to PNG.
 * Uses Windows GDI+ via PowerShell on Windows, Inkscape/LibreOffice/ImageMagick on Linux,
 * and falls back to pure-JS embedded raster extraction on serverless runtimes (no Railway).
 */
export async function convertEmfToPng(inputPath) {
    // Verify input file exists
    try {
        await fs.access(inputPath);
    } catch (e) {
        console.error(`[EMF Converter] Input file not found: ${inputPath}`);
        return null;
    }

    const outputPath = inputPath.replace(/\.(emf|wmf)$/i, '.png');

    // Check if PNG already exists (to avoid duplicate work)
    try {
        await fs.access(outputPath);
        return outputPath;
    } catch (e) {
        // Continue to conversion
    }

    if (os.platform() === 'win32') {
        return convertOnWindows(inputPath, outputPath);
    } else {
        return convertOnLinux(inputPath, outputPath);
    }
}

function convertOnWindows(inputPath, outputPath) {
    // ... existing implementation ...
    // Use single quotes for PowerShell literal strings and escape single quotes in path
    const escapedInput = inputPath.replace(/'/g, "''");
    const escapedOutput = outputPath.replace(/'/g, "''");

    const psScript = `
$ErrorActionPreference = 'Stop'
Try {
    Add-Type -AssemblyName System.Drawing
    $in = '${escapedInput}'
    $out = '${escapedOutput}'
    
    Write-Host "DEBUG: Loading metafile from $in"
    
    $img = New-Object System.Drawing.Imaging.Metafile($in)
    
    $width = [int]$img.Width
    $height = [int]$img.Height
    
    if ($width -le 1 -or $height -le 1) {
        $width = [int]$img.PhysicalDimension.Width
        $height = [int]$img.PhysicalDimension.Height
    }
    
    if ($width -le 0 -or $height -le 0) {
        Throw "Invalid image dimensions: $($width)x$($height)"
    }

    Write-Host "DEBUG: Dimensions: $($width)x$($height)"
    
    if ($width -gt 8192 -or $height -gt 8192) {
        $ratio = [Math]::Min(8192/$width, 8192/$height)
        $width = [int]($width * $ratio)
        $height = [int]($height * $ratio)
        Write-Host "DEBUG: Downscaling to $($width)x$($height)"
    }
    
    $bmp = New-Object System.Drawing.Bitmap($width, $height)
    $bmp.SetResolution(96, 96) 
    
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($img, 0, 0, $width, $height)
    
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    
    $g.Dispose()
    $bmp.Dispose()
    $img.Dispose()
    
    Write-Output "SUCCESS"
} Catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg += " ($($_.Exception.InnerException.Message))" }
    Write-Error "EMF Conversion Error: $msg"
    
    if ($g) { try { $g.Dispose() } catch {} }
    if ($bmp) { try { $bmp.Dispose() } catch {} }
    if ($img) { try { $img.Dispose() } catch {} }
    Exit 1
}
`.trim();

    return new Promise((resolve) => {
        const buffer = Buffer.from(psScript, 'utf16le');
        const encodedScript = buffer.toString('base64');

        const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript]);

        let errorData = '';
        let stdoutData = '';

        ps.stdout.on('data', (data) => {
            const msg = data.toString();
            stdoutData += msg;
            if (msg.includes('DEBUG:')) {
                console.log(`[EMF Converter PS] ${msg.trim()}`);
            }
        });
        ps.stderr.on('data', (data) => {
            errorData += data.toString();
        });

        ps.on('error', (err) => {
            console.error(`[EMF Converter] Spawn error: ${err.message}`);
            resolve(null);
        });

        const timeout = setTimeout(() => {
            ps.kill();
            console.error(`[EMF Converter] Timeout converting ${path.basename(inputPath)}`);
            resolve(null);
        }, 15000);

        ps.on('close', (code) => {
            clearTimeout(timeout);
            if (code === 0 && stdoutData.includes('SUCCESS')) {
                console.log(`[EMF Converter] Successfully converted: ${path.basename(inputPath)} -> PNG`);
                resolve(outputPath);
            } else {
                const errorMessage = errorData || stdoutData || 'Unknown error';
                console.error(`[EMF Converter] Failed for ${path.basename(inputPath)} (Code ${code}): ${errorMessage}`);
                resolve(null);
            }
        });
    });
}

async function convertOnLinux(inputPath, outputPath) {
    // 1. Try local OS tools first (if available)
    let cmd = '';
    let args = [];

    if (commandExists('inkscape')) {
        cmd = 'inkscape';
        args = [inputPath, '--export-filename=' + outputPath];
    } else if (commandExists('soffice')) {
        cmd = 'soffice';
        args = ['--headless', '--convert-to', 'png', '--outdir', path.dirname(outputPath), inputPath];
    } else if (commandExists('magick')) {
        cmd = 'magick';
        args = [inputPath, outputPath];
    }

    if (cmd) {
        console.log(`[EMF Converter] Attempting local conversion using ${cmd}...`);
        return new Promise((resolve) => {
            const proc = spawn(cmd, args);
            let errorData = '';
            proc.stderr.on('data', (data) => { errorData += data.toString(); });

            const timeout = setTimeout(() => {
                proc.kill();
                console.error(`[EMF Converter] Linux timeout converting ${path.basename(inputPath)} using ${cmd}`);
                resolve(null);
            }, 15000);

            proc.on('close', async (code) => {
                clearTimeout(timeout);
                if (code === 0) {
                    try {
                        await fs.access(outputPath);
                        console.log(`[EMF Converter] Successfully converted on Linux: ${path.basename(inputPath)} -> PNG using ${cmd}`);
                        resolve(outputPath);
                    } catch (e) {
                        resolve(null);
                    }
                } else {
                    console.error(`[EMF Converter] Failed for ${path.basename(inputPath)} using ${cmd} (Code ${code}): ${errorData}`);
                    resolve(null);
                }
            });

            proc.on('error', (err) => {
                clearTimeout(timeout);
                console.error(`[EMF Converter] Spawn error on Linux using ${cmd}: ${err.message}`);
                resolve(null);
            });
        });
    }

    // 2. Serverless Pure-JS Fallback: extract embedded PNG/JPEG/DIB directly from EMF/WMF
    try {
        const metaBuf = await fs.readFile(inputPath);
        const extracted = extractEmbeddedRasterFromMetafile(metaBuf);
        if (extracted && extracted.data) {
            const targetOut = extracted.ext === '.png'
                ? outputPath
                : outputPath.replace(/\.png$/i, extracted.ext);
            await fs.writeFile(targetOut, extracted.data);
            console.log(`[EMF Converter] Pure-JS metafile raster extracted: ${path.basename(targetOut)} (${extracted.data.length} bytes)`);
            return targetOut;
        }
    } catch (e) {
        console.warn(`[EMF Converter] Pure-JS extraction warning for ${path.basename(inputPath)}:`, e.message);
    }

    console.warn(`[EMF Converter] Pure vector EMF without embedded raster on serverless Linux: ${path.basename(inputPath)}`);
    return null;
}