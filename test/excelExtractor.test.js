import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import XLSX from 'xlsx';
import {
    extractCleanBoqTablesFromMatrix,
    parseDrawingAnchors,
    readWorkbookSheets
} from '../server/fastExtractor.js';
import { extractEmbeddedRasterFromMetafile } from '../server/utils/emfConverter.js';

let passed = 0;
async function check(name, fn) {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
}

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
    'hex'
);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boq-excel-test-'));

function buildSyntheticXlsx(fileName, { sheets, extraEntries = {} }) {
    const wb = XLSX.utils.book_new();
    for (const s of sheets) {
        const ws = s.ws || XLSX.utils.aoa_to_sheet(s.aoa || []);
        if (s.merges) ws['!merges'] = s.merges;
        XLSX.utils.book_append_sheet(wb, ws, s.name);
    }
    const basePath = path.join(tmpDir, fileName);
    XLSX.writeFile(wb, basePath);

    if (Object.keys(extraEntries).length > 0) {
        const zip = new AdmZip(basePath);
        for (const [entryPath, content] of Object.entries(extraEntries)) {
            const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
            const existing = zip.getEntry(entryPath);
            if (existing) zip.deleteFile(entryPath);
            zip.addFile(entryPath, buf);
        }
        zip.writeZip(basePath);
    }
    return basePath;
}

async function runExtractorDry(filePath) {
    const sheetsData = await readWorkbookSheets(filePath);
    const anchorData = await parseDrawingAnchors(filePath);
    // Assign mock URLs to every parsed anchor (simulating Supabase upload without network)
    const assignUrls = (map) => {
        for (const list of Object.values(map || {})) {
            for (const a of list) {
                if (!a.uploadedUrl && a.mediaFileName) {
                    a.uploadedUrl = `https://example.supabase.co/storage/v1/object/public/extracted-images/sessions/test/boq/${a.mediaFileName}`;
                }
            }
        }
    };
    assignUrls(anchorData.anchorsBySheetId);
    assignUrls(anchorData.anchorsBySheetName);
    assignUrls(anchorData.anchorsBySheetIndex);

    const res = extractCleanBoqTablesFromMatrix(sheetsData, {
        anchorsBySheetId: anchorData.anchorsBySheetId,
        anchorsBySheetName: anchorData.anchorsBySheetName,
        anchorsBySheetIndex: anchorData.anchorsBySheetIndex
    });
    return { sheetsData, anchorData, res };
}

try {
    // 1. Non-A1 origin (!ref = C5:H9) with floating drawings aligned to absolute Excel coordinates
    await check('1. Non-A1 sheet origin (!ref = C5:H9) keeps exact row & col alignment with drawings', async () => {
        const ws = {};
        const set = (addr, v, t = 's') => { ws[addr] = { t, v }; };
        set('C5', 'S.N'); set('D5', 'Indicative Images'); set('E5', 'Description'); set('F5', 'Qty'); set('G5', 'Unit'); set('H5', 'Rate');
        set('C6', '1'); set('E6', 'Executive Ergonomic Task Chair'); set('F6', 10, 'n'); set('G6', 'Nos'); set('H6', 250, 'n');
        set('C7', '2'); set('E7', 'Conference Meeting Table 2400x1200'); set('F7', 2, 'n'); set('G7', 'Nos'); set('H7', 900, 'n');
        ws['!ref'] = 'C5:H7';

        const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>3</xdr:col><xdr:colOff>10000</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>10000</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Pic1"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>3</xdr:col><xdr:colOff>10000</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>10000</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>3</xdr:col><xdr:colOff>500000</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>500000</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="Pic2"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
</xdr:wsDr>`;

        const fp = buildSyntheticXlsx('non_a1.xlsx', {
            sheets: [{ name: 'Furniture BOQ', ws }],
            extraEntries: {
                'xl/media/image1.png': TINY_PNG,
                'xl/media/image2.png': TINY_PNG,
                'xl/worksheets/_rels/sheet1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`,
                'xl/drawings/_rels/drawing1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/>
</Relationships>`,
                'xl/drawings/drawing1.xml': drawingXml
            }
        });

        const { res } = await runExtractorDry(fp);
        assert.equal(res.tables.length, 1);
        const rows = res.tables[0].rows;
        assert.equal(rows.length, 2);
        assert.equal(rows[0].cells[1].images.length, 1);
        assert.ok(rows[0].cells[1].images[0].url.endsWith('/image1.png'));
        assert.equal(rows[1].cells[1].images.length, 1);
        assert.ok(rows[1].cells[1].images[0].url.endsWith('/image2.png'));
    });

    // 2. Unprefixed OOXML drawing XML (LibreOffice / Google Sheets / openpyxl) + mc:AlternateContent + grpSp + stacked duplicates
    await check('2. Unprefixed XML tags, AlternateContent, grouped shapes (grpSp), and duplicate dedup', async () => {
        const aoa = [
            ['SL', 'Photo', 'Description', 'Qty', 'Unit', 'Rate'],
            ['1', '', 'Lounge Armchair', 4, 'Nos', 420],
            ['2', '', 'Coffee Table', 2, 'Nos', 180],
            ['3', '', 'Modular Sofa', 1, 'Set', 1200]
        ];
        const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <twoCellAnchor>
    <from><col>1</col><colOff>0</colOff><row>1</row><rowOff>0</rowOff></from>
    <to><col>1</col><colOff>500000</colOff><row>1</row><rowOff>500000</rowOff></to>
    <pic><nvPicPr><cNvPr id="1" name="P1"/></nvPicPr><blipFill><a:blip r:embed="rId1"/></blipFill></pic>
  </twoCellAnchor>
  <!-- Exact stacked duplicate of rId1 on Row 2 (0-based row 1) -->
  <twoCellAnchor>
    <from><col>1</col><colOff>0</colOff><row>1</row><rowOff>0</rowOff></from>
    <to><col>1</col><colOff>500000</colOff><row>1</row><rowOff>500000</rowOff></to>
    <pic><nvPicPr><cNvPr id="2" name="P1_dup"/></nvPicPr><blipFill><a:blip r:embed="rId1"/></blipFill></pic>
  </twoCellAnchor>
  <!-- AlternateContent Choice/Fallback on Row 3 (0-based row 2): must NOT double count -->
  <mc:AlternateContent>
    <mc:Choice Requires="a14">
      <oneCellAnchor>
        <from><col>1</col><colOff>0</colOff><row>2</row><rowOff>0</rowOff></from>
        <pic><nvPicPr><cNvPr id="3" name="P2"/></nvPicPr><blipFill><a:blip r:embed="rId2"/></blipFill></pic>
      </oneCellAnchor>
    </mc:Choice>
    <mc:Fallback>
      <oneCellAnchor>
        <from><col>1</col><colOff>0</colOff><row>2</row><rowOff>0</rowOff></from>
        <pic><nvPicPr><cNvPr id="4" name="P2_fb"/></nvPicPr><blipFill><a:blip r:embed="rId3"/></blipFill></pic>
      </oneCellAnchor>
    </mc:Fallback>
  </mc:AlternateContent>
  <!-- Grouped shape containing 2 distinct product angles on Row 4 (0-based row 3) -->
  <twoCellAnchor>
    <from><col>1</col><colOff>0</colOff><row>3</row><rowOff>0</rowOff></from>
    <to><col>1</col><colOff>500000</colOff><row>3</row><rowOff>500000</rowOff></to>
    <grpSp>
      <pic><nvPicPr><cNvPr id="5" name="P3a"/></nvPicPr><blipFill><a:blip r:embed="rId3"/></blipFill></pic>
      <pic><nvPicPr><cNvPr id="6" name="P3b"/></nvPicPr><blipFill><a:blip r:embed="rId4"/></blipFill></pic>
    </grpSp>
  </twoCellAnchor>
</wsDr>`;

        const fp = buildSyntheticXlsx('unprefixed_grp_dedup.xlsx', {
            sheets: [{ name: 'BOQ', aoa }],
            extraEntries: {
                'xl/media/img1.png': TINY_PNG,
                'xl/media/img2.png': TINY_PNG,
                'xl/media/img3.png': TINY_PNG,
                'xl/media/img4.png': TINY_PNG,
                'xl/worksheets/_rels/sheet1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`,
                'xl/drawings/_rels/drawing1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img2.png"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img3.png"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img4.png"/>
</Relationships>`,
                'xl/drawings/drawing1.xml': drawingXml
            }
        });

        const { res } = await runExtractorDry(fp);
        const rows = res.tables[0].rows;
        assert.equal(rows.length, 3);
        assert.equal(rows[0].cells[1].images.length, 1, 'Stacked duplicate should collapse to 1');
        assert.equal(rows[1].cells[1].images.length, 1, 'AlternateContent Choice should not double-count Fallback');
        assert.ok(rows[1].cells[1].images[0].url.endsWith('/img2.png'));
        assert.equal(rows[2].cells[1].images.length, 2, 'Grouped shape should keep both distinct images');
    });

    // 3. Vertically merged multi-row items (including last item merged rows 7..11) + section banners preserved
    await check('3. Vertically merged multi-row items & last merged row retain images + section labels', async () => {
        const aoa = [
            ['S.N', 'Image', 'Description', 'Qty', 'Unit', 'Rate'],
            ['', '', 'Ground Floor Reception', '', '', ''],
            ['1', '', 'Reception Counter Custom Veneer', 1, 'Nos', 3500],
            ['', '', '', '', '', ''],
            ['', '', '', '', '', ''],
            ['', '', '', '', '', ''],
            ['', '', 'Executive Suite', '', '', ''],
            ['2', '', 'Executive Desk Set', 2, 'Nos', 1800],
            ['', '', '', '', '', ''],
            ['', '', '', '', '', ''],
            ['', '', '', '', '', ''],
            ['', '', '', '', '', '']
        ];
        // Merge row 3..6 (0-based 2..5) and last item row 8..12 (0-based 7..11)
        const merges = [
            { s: { r: 2, c: 1 }, e: { r: 5, c: 1 } },
            { s: { r: 7, c: 1 }, e: { r: 11, c: 1 } }
        ];
        const drawingXml = `<?xml version="1.0" encoding="UTF-8"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>1</xdr:col><xdr:colOff>500000</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>500000</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="M1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>7</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>1</xdr:col><xdr:colOff>500000</xdr:colOff><xdr:row>11</xdr:row><xdr:rowOff>500000</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="M2"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
</xdr:wsDr>`;

        const fp = buildSyntheticXlsx('merged_rows.xlsx', {
            sheets: [{ name: 'Schedule', aoa, merges }],
            extraEntries: {
                'xl/media/m1.png': TINY_PNG,
                'xl/media/m2.png': TINY_PNG,
                'xl/worksheets/_rels/sheet1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`,
                'xl/drawings/_rels/drawing1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/m1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/m2.png"/>
</Relationships>`,
                'xl/drawings/drawing1.xml': drawingXml
            }
        });

        const { res } = await runExtractorDry(fp);
        const rows = res.tables[0].rows;
        assert.equal(rows.length, 2);
        assert.equal(rows[0].sectionLabel, 'Ground Floor Reception');
        assert.equal(rows[0].cells[1].images.length, 1);
        assert.ok(rows[0].cells[1].images[0].url.endsWith('/m1.png'));
        assert.equal(rows[1].sectionLabel, 'Executive Suite');
        assert.equal(rows[1].cells[1].images.length, 1, 'Last merged row image must not be dropped');
        assert.ok(rows[1].cells[1].images[0].url.endsWith('/m2.png'));
    });

    // 4. Modern Excel 365 "Place in Cell" (richData + metadata.xml + vm="...") with #VALUE! text cleared
    await check('4. Excel 365 Place-in-Cell (richData + vm) extracts images and strips #VALUE! placeholder', async () => {
        const aoa = [
            ['SL', 'Visual', 'Description', 'Qty', 'Unit', 'Rate'],
            ['1', '#VALUE!', 'Acoustic Booth Single', 3, 'Nos', 2400],
            ['2', '#VALUE!', 'Visitor Chair Fabric', 12, 'Nos', 150]
        ];
        const fp = buildSyntheticXlsx('excel365_incell.xlsx', { sheets: [{ name: 'Offer', aoa }] });
        // Inject vm="1" and vm="2" onto B2 and B3 in xl/worksheets/sheet1.xml + richData files
        const zip = new AdmZip(fp);
        let sheetXml = zip.getEntry('xl/worksheets/sheet1.xml').getData().toString('utf8');
        sheetXml = sheetXml.replace('<c r="B2"', '<c r="B2" vm="1"').replace('<c r="B3"', '<c r="B3" vm="2"');
        zip.deleteFile('xl/worksheets/sheet1.xml');
        zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(sheetXml, 'utf8'));
        zip.addFile('xl/media/incell1.png', TINY_PNG);
        zip.addFile('xl/media/incell2.png', TINY_PNG);
        zip.addFile('xl/metadata.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <metadataTypes count="1">
    <metadataType name="XLRICHVALUE" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1"/>
  </metadataTypes>
  <futureMetadata name="XLRICHVALUE" count="2">
    <bk><extLst/></bk>
    <bk><extLst/></bk>
  </futureMetadata>
  <valueMetadata count="2">
    <bk><rc t="1" v="0"/></bk>
    <bk><rc t="1" v="1"/></bk>
  </valueMetadata>
</metadata>`, 'utf8'));
        zip.addFile('xl/richData/rdrichvaluestructure.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<rvStructures xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata">
  <s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/></s>
</rvStructures>`, 'utf8'));
        zip.addFile('xl/richData/rdrichvalue.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<rvData xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata">
  <rv s="0"><v>0</v><v>5</v></rv>
  <rv s="0"><v>1</v><v>5</v></rv>
</rvData>`, 'utf8'));
        zip.addFile('xl/richData/richValueRel.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<richValueRels xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <rel r:id="rId1"/>
  <rel r:id="rId2"/>
</richValueRels>`, 'utf8'));
        zip.addFile('xl/richData/_rels/richValueRel.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/incell1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/incell2.png"/>
</Relationships>`, 'utf8'));
        zip.writeZip(fp);

        const { res } = await runExtractorDry(fp);
        const rows = res.tables[0].rows;
        assert.equal(rows.length, 2);
        assert.equal(rows[0].cells[1].value, '', '#VALUE! text should be cleared for Place-in-Cell image');
        assert.equal(rows[0].cells[1].images.length, 1);
        assert.ok(rows[0].cells[1].images[0].url.endsWith('/incell1.png'));
        assert.equal(rows[1].cells[1].value, '');
        assert.equal(rows[1].cells[1].images.length, 1);
        assert.ok(rows[1].cells[1].images[0].url.endsWith('/incell2.png'));
    });

    // 5. WPS Office DISPIMG (xl/cellimages.xml)
    await check('5. WPS Office DISPIMG (xl/cellimages.xml) extracts in-cell images cleanly', async () => {
        const aoa = [
            ['SL', 'Picture', 'Description', 'Qty', 'Unit', 'Rate'],
            ['1', '=DISPIMG("ID_AABBCC1122334455",1)', 'Bar Stool Upholstered', 6, 'Nos', 95],
            ['2', '=DISPIMG("ID_DDEEFF6677889900",1)', 'Cafe Round Table', 3, 'Nos', 210]
        ];
        const fp = buildSyntheticXlsx('wps_dispimg.xlsx', {
            sheets: [{ name: 'WPS BOQ', aoa }],
            extraEntries: {
                'xl/media/wps1.png': TINY_PNG,
                'xl/media/wps2.png': TINY_PNG,
                'xl/cellimages.xml': `<?xml version="1.0" encoding="UTF-8"?>
<etc:cellImages xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData" xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="ID_AABBCC1122334455"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></etc:cellImage>
  <etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="ID_DDEEFF6677889900"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic></etc:cellImage>
</etc:cellImages>`,
                'xl/_rels/cellimages.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps2.png"/>
</Relationships>`
            }
        });

        const { res } = await runExtractorDry(fp);
        const rows = res.tables[0].rows;
        assert.equal(rows.length, 2);
        assert.equal(rows[0].cells[1].value, '');
        assert.ok(rows[0].cells[1].images[0].url.endsWith('/wps1.png'));
        assert.equal(rows[1].cells[1].value, '');
        assert.ok(rows[1].cells[1].images[0].url.endsWith('/wps2.png'));
    });

    // 6. Real-world file: ASE-QTN-OQEP-PRESENTATION.xlsx (if present locally)
    const asePath = 'C:/Users/Salam/Desktop/PowerToys.MouseWithoutBorders/ScreenCaptures/ASE-QTN-OQEP-PRESENTATION.xlsx';
    if (fs.existsSync(asePath)) {
        await check('6. Real workbook ASE-QTN-OQEP-PRESENTATION.xlsx: 112 rows, Brand Image col, 448 stacked anchors -> 1 clean image/row, EMF -> valid PNG', async () => {
            const { res, anchorData } = await runExtractorDry(asePath);
            assert.equal(res.tables.length, 1);
            const t = res.tables[0];
            assert.equal(t.rows.length, 112);
            const brandImgCol = t.header.indexOf('Brand Image');
            assert.equal(brandImgCol, 3);
            let totalImages = 0;
            for (const r of t.rows) {
                assert.equal(r.cells[brandImgCol].images.length, 1, 'Each row should dedupe 4 stacked identical anchors to 1 image');
                totalImages += r.cells[brandImgCol].images.length;
            }
            assert.equal(totalImages, 112);

            // Verify image71.emf converts purely in JS to a valid compressed PNG (not BMP!)
            const emfBuf = anchorData.mediaEntriesByName['image71.emf']?.getData();
            assert.ok(emfBuf, 'Expected image71.emf in workbook');
            const converted = extractEmbeddedRasterFromMetafile(emfBuf);
            assert.equal(converted?.ext, '.png', 'Pure-JS EMF DIB extraction should emit .png');
            assert.deepEqual(converted.data.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
            assert.equal(converted.data.readUInt32BE(16), 435);
            assert.equal(converted.data.readUInt32BE(20), 354);
            assert.ok(converted.data.length < emfBuf.length, 'PNG should be smaller than uncompressed EMF DIB');
        });
    }

    // 7. Real-world file: big_1.xlsx (if present in scratch)
    const big1Path = 'C:/Users/Salam/.gemini/antigravity/brain/ed26ab9f-5bff-4025-aced-fe9a2192fd02/scratch/big_1.xlsx';
    if (fs.existsSync(big1Path)) {
        await check('7. Real workbook big_1.xlsx: 121 rows across 2 sheets, 99 rows with images preserved', async () => {
            const { res } = await runExtractorDry(big1Path);
            assert.equal(res.tables.length, 1);
            const t = res.tables[0];
            assert.equal(t.rows.length, 121);
            const imgCol = t.header.indexOf('INDICATIVE IMAGE');
            assert.equal(imgCol, 2);
            const rowsWithImgs = t.rows.filter(r => r.cells[imgCol]?.images?.length > 0).length;
            assert.equal(rowsWithImgs, 99);
            // Multi-image rows in Section 2 must keep multiple distinct images
            const multiImgRows = t.rows.filter(r => (r.cells[imgCol]?.images?.length || 0) > 1).length;
            assert.ok(multiImgRows >= 5, `Expected multi-image rows in Section 2, got ${multiImgRows}`);
        });
    }

    // 8. Real-world files: tender.xlsx & tender 3 .xlsx
    for (const rel of ['tender.xlsx', 'tender 3 .xlsx']) {
        const full = path.resolve(rel);
        if (fs.existsSync(full)) {
            await check(`8. Real workbook ${rel} extracts cleanly without errors`, async () => {
                const { res } = await runExtractorDry(full);
                assert.ok(res.tables.length >= 1, `Expected >= 1 table in ${rel}`);
                assert.ok(res.tables[0].rows.length > 0, `Expected data rows in ${rel}`);
            });
        }
    }

    // 9. Adjacent untitled image column outside header bounds
    await check('9. Untitled adjacent image column right of last header is auto-captured as IMAGE', async () => {
        const aoa = [
            ['S.N', 'Description', 'Qty', 'Unit', 'Rate'],
            ['1', 'Modular Workstation 2-Way', 5, 'Set', 680],
            ['2', 'Pedestal 3-Drawer Mobile', 10, 'Nos', 95]
        ];
        // Images placed in Column F (0-based col 5, 1-based col 6), right outside A..E!
        const drawingXml = `<?xml version="1.0" encoding="UTF-8"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>5</xdr:col><xdr:colOff>500000</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>500000</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Adj1"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>5</xdr:col><xdr:colOff>500000</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>500000</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Adj2"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic>
  </xdr:twoCellAnchor>
</xdr:wsDr>`;

        const fp = buildSyntheticXlsx('adjacent_img_col.xlsx', {
            sheets: [{ name: 'BOQ', aoa }],
            extraEntries: {
                'xl/media/adj1.png': TINY_PNG,
                'xl/media/adj2.png': TINY_PNG,
                'xl/worksheets/_rels/sheet1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`,
                'xl/drawings/_rels/drawing1.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/adj1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/adj2.png"/>
</Relationships>`,
                'xl/drawings/drawing1.xml': drawingXml
            }
        });

        const { res } = await runExtractorDry(fp);
        const t = res.tables[0];
        assert.equal(t.header[5], 'IMAGE');
        assert.equal(t.rows[0].cells[5].images.length, 1);
        assert.equal(t.rows[1].cells[5].images.length, 1);
    });

    console.log(`\n✅ excelExtractor.test.js: ${passed} checks passed.`);
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}
