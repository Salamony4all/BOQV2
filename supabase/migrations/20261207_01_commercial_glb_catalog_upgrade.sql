-- Upgrade catalog_products & fabrication_catalog from legacy antique/rustic Poly Haven proxies
-- to visually-verified modern commercial CC-BY-4.0 PBR GLB models (Office, Hotel, Kitchen, Custom).
-- Preserves any official manufacturer `.glb` URL not pointing at `/api/models/glb/`.

update public.catalog_products
set model_glb_url = case
  -- Priority 1: Designer Workstations & Office Workspace Lounges
  when item_type = 'task-chair' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(conference|meeting|boardroom|ribbed)' then 'https://boqv-2.vercel.app/api/models/glb/conference-chair-ribbed.glb'
  when item_type = 'task-chair' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(executive|director|manager|high[- ]?back)' and lower(coalesce(description,'')) ~ 'leather' then 'https://boqv-2.vercel.app/api/models/glb/executive-chair-leather.glb'
  when item_type = 'task-chair' and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/executive-chair-cream.glb'
  when item_type = 'task-chair' then 'https://boqv-2.vercel.app/api/models/glb/task-chair-mesh.glb'
  when item_type = 'workstation' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(sit[- ]?stand|height[- ]?adjustable|standing)' then 'https://boqv-2.vercel.app/api/models/glb/workstation-sitstand.glb'
  when item_type = 'workstation' then 'https://boqv-2.vercel.app/api/models/glb/workstation-bay-oak.glb'
  when item_type = 'l-desk' then 'https://boqv-2.vercel.app/api/models/glb/l-desk-executive-return.glb'
  when item_type = 'desk' then 'https://boqv-2.vercel.app/api/models/glb/desk-executive-oak.glb'
  when item_type = 'desk-return' then 'https://boqv-2.vercel.app/api/models/glb/credenza-modern-white-oak.glb'
  when item_type = 'reception-desk' then 'https://boqv-2.vercel.app/api/models/glb/bar-table-walnut.glb'
  when item_type in ('meeting-table', 'dining-table', 'table') and item_shape in ('round', 'circle', 'oval') then 'https://boqv-2.vercel.app/api/models/glb/meeting-table-round.glb'
  when item_type in ('meeting-table', 'dining-table', 'table') then 'https://boqv-2.vercel.app/api/models/glb/meeting-table-rect-2m.glb'
  when item_type = 'bar-table' then 'https://boqv-2.vercel.app/api/models/glb/bar-table-walnut.glb'
  when item_type = 'coffee-table' and item_shape in ('round', 'circle', 'oval') then 'https://boqv-2.vercel.app/api/models/glb/coffee-table-round-glass.glb'
  when item_type = 'coffee-table' and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/coffee-table-marble-gold.glb'
  when item_type = 'coffee-table' then 'https://boqv-2.vercel.app/api/models/glb/coffee-table-walnut.glb'
  when item_type = 'side-table' then 'https://boqv-2.vercel.app/api/models/glb/side-table-marble.glb'
  when item_type = 'console-table' then 'https://boqv-2.vercel.app/api/models/glb/bar-table-walnut.glb'
  when item_type = 'armchair' and item_shape in ('round', 'curved') then 'https://boqv-2.vercel.app/api/models/glb/lounge-armchair-curved.glb'
  when item_type in ('armchair', 'lounger') and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/statement-lounge-emerald.glb'
  when item_type in ('armchair', 'lounger') then 'https://boqv-2.vercel.app/api/models/glb/lounge-armchair-boucle.glb'
  when item_type = 'l-sofa' then 'https://boqv-2.vercel.app/api/models/glb/l-sofa-sectional-corner.glb'
  when item_type = 'sofa' and lower(coalesce(description,'')) ~ 'leather' then 'https://boqv-2.vercel.app/api/models/glb/lounge-sofa-leather.glb'
  when item_type = 'sofa' then 'https://boqv-2.vercel.app/api/models/glb/lounge-sofa-3seat-dark.glb'
  when item_type = 'pouf' then 'https://boqv-2.vercel.app/api/models/glb/pouf-round-charcoal.glb'
  when item_type in ('pedestal', 'filing') then 'https://boqv-2.vercel.app/api/models/glb/pedestal-mobile-rolling.glb'
  when item_type = 'shelving' then 'https://boqv-2.vercel.app/api/models/glb/shelving-steel-oak.glb'

  -- Priority 2: Hotel & Hospitality Furniture
  when item_type in ('double-bed', 'bed') and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(queen|160)' then 'https://boqv-2.vercel.app/api/models/glb/hotel-bed-queen-tufted.glb'
  when item_type in ('double-bed', 'bed') then 'https://boqv-2.vercel.app/api/models/glb/hotel-bed-king-tufted.glb'
  when item_type in ('single-bed', 'mattress', 'bunk-bed') then 'https://boqv-2.vercel.app/api/models/glb/hotel-bed-single-oak.glb'
  when item_type = 'bedside-table' then 'https://boqv-2.vercel.app/api/models/glb/hotel-nightstand-walnut.glb'
  when item_type = 'wardrobe' and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/hotel-wardrobe-mirrored.glb'
  when item_type in ('wardrobe', 'locker') then 'https://boqv-2.vercel.app/api/models/glb/hotel-wardrobe-sliding.glb'
  when item_type = 'dresser' then 'https://boqv-2.vercel.app/api/models/glb/hotel-dresser-walnut.glb'
  when item_type = 'tv-unit' then 'https://boqv-2.vercel.app/api/models/glb/credenza-walnut-media.glb'
  when item_type in ('dining-chair', 'auditorium-seat') and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/hotel-dining-chair-velvet.glb'
  when item_type in ('dining-chair', 'auditorium-seat') then 'https://boqv-2.vercel.app/api/models/glb/hotel-dining-chair-leather.glb'
  when item_type = 'chair' then 'https://boqv-2.vercel.app/api/models/glb/hotel-dining-chair-shell.glb'
  when item_type = 'stool' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ 'counter' then 'https://boqv-2.vercel.app/api/models/glb/hotel-counter-stool-grey.glb'
  when item_type = 'stool' then 'https://boqv-2.vercel.app/api/models/glb/hotel-bar-stool-charcoal.glb'
  when item_type = 'bench' then 'https://boqv-2.vercel.app/api/models/glb/hotel-bench-tufted.glb'
  when item_type = 'mirror' and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/hotel-mirror-gold-geo.glb'
  when item_type = 'mirror' then 'https://boqv-2.vercel.app/api/models/glb/hotel-mirror-black.glb'

  -- Priority 3: Branded Kitchen Cabinets & Appliances
  when item_type in ('kitchen', 'kitchen-counter') and lower(coalesce(description,'')) ~ '(flut|slat|oak|walnut)' then 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-fluted-1200.glb'
  when item_type in ('kitchen', 'kitchen-counter') then 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-handleless.glb'
  when item_type in ('credenza', 'cabinet', 'storage') and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-fluted-1200.glb'
  when item_type in ('credenza', 'cabinet', 'storage') then 'https://boqv-2.vercel.app/api/models/glb/credenza-modern-white-oak.glb'
  when item_type = 'appliance' then 'https://boqv-2.vercel.app/api/models/glb/kitchen-range-pro.glb'

  -- Priority 4: Custom Booths, Lighting, Art & Statement Pieces
  when item_type = 'booth' then 'https://boqv-2.vercel.app/api/models/glb/banquette-corner-l.glb'
  when item_type = 'plant' then 'https://boqv-2.vercel.app/api/models/glb/statement-plant-tropical.glb'
  when item_type = 'lamp' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(floor|standing)' then 'https://boqv-2.vercel.app/api/models/glb/hotel-floor-lamp-brass.glb'
  when item_type = 'lamp' and lower(coalesce(model,'') || ' ' || coalesce(description,'')) ~ '(table|bedside)' then 'https://boqv-2.vercel.app/api/models/glb/hotel-table-lamp-white.glb'
  when item_type = 'lamp' and product_tier = 'high' then 'https://boqv-2.vercel.app/api/models/glb/statement-chandelier-opal.glb'
  when item_type = 'lamp' then 'https://boqv-2.vercel.app/api/models/glb/statement-chandelier-linear.glb'
  when item_type in ('screen', 'partition', 'whiteboard', 'acoustic-panel') then 'https://boqv-2.vercel.app/api/models/glb/statement-wall-art-bw.glb'
  else model_glb_url
end
where item_type is not null
  and (model_glb_url is null or model_glb_url like '%/api/models/glb/%');

update public.fabrication_catalog
set model_glb_url = case
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(banquette|booth)' then 'https://boqv-2.vercel.app/api/models/glb/banquette-corner-l.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(wardrobe)' then 'https://boqv-2.vercel.app/api/models/glb/hotel-wardrobe-mirrored.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(kitchen|pantry|island)' then 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-fluted-1200.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(credenza|sideboard|cabinet|locker)' then 'https://boqv-2.vercel.app/api/models/glb/credenza-modern-white-oak.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(reception|counter|kiosk|bar)' then 'https://boqv-2.vercel.app/api/models/glb/bar-table-walnut.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(boardroom|conference|table)' then 'https://boqv-2.vercel.app/api/models/glb/meeting-table-rect-long.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(wall[- ]?art|artwork|gallery)' then 'https://boqv-2.vercel.app/api/models/glb/statement-wall-art-gold.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(shelf|shelving|divider)' then 'https://boqv-2.vercel.app/api/models/glb/shelving-steel-oak.glb'
  when lower(coalesce(design_build_subtype,'') || ' ' || coalesce(sub_category,'') || ' ' || coalesce(name,'')) ~ '(planter)' then 'https://boqv-2.vercel.app/api/models/glb/statement-planter-black.glb'
  else 'https://boqv-2.vercel.app/api/models/glb/credenza-modern-white-oak.glb'
end
where model_glb_url is null or model_glb_url like '%/api/models/glb/%';
