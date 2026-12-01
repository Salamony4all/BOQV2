-- Product-level price-range tiering, authentic Raha / Cloud Nine bed & sofa coverage,
-- URL-based CC0 .glb model enrichment, hybrid search updates, and digest RLS hardening.

alter table public.catalog_products
  add column if not exists product_tier text check (product_tier in ('budgetary', 'mid', 'high')),
  add column if not exists model_glb_url text;

alter table public.fabrication_catalog
  add column if not exists model_glb_url text;

create index if not exists idx_catalog_products_product_tier
  on public.catalog_products (product_tier);

-- 1. Add authentic Raha & Cloud Nine by Raha bed sets (divan base + headboard + mattress)
--    plus Raha's Oman-made sofas and lounge armchairs (from rahaoman.com store catalog).
insert into public.catalog_products (
  brand_id, model, model_normalized, family, main_category, sub_category, archetype,
  description, price, currency, price_source, image_url, source_image_url, official_url,
  verified, source, item_type, item_tag_source, updated_at
)
select
  b.id,
  v.model,
  trim(regexp_replace(lower(v.model), '[^a-z0-9]+', ' ', 'g')),
  v.family,
  v.main_category,
  v.sub_category,
  v.archetype,
  v.description,
  v.price::numeric,
  'OMR',
  'scraped_retail',
  v.image_url,
  v.image_url,
  v.official_url,
  true,
  'official-site:' || b.official_domain,
  v.item_type,
  'rules',
  now()
from (values
  -- Raha Bed Sets (Divan Bed Base + Headboard + Mattress options) across Budgetary / Mid / High
  ('raha', 'Ahlam Divan Single Bed Set 90x190', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 95.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/Ahlam-001.jpg', 'https://www.rahaoman.com/product/ahlam-mattress/', 'Single bed. Ahlam Divan Single Bed Set by Raha (Oman): divan bed base, headboard and Ahlam spring mattress, single size 90 x 190 cm.'),
  ('raha', 'Regular Bonnell Divan Single Bed Set 90x190', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 115.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/Regular-1-1-scaled.jpg', 'https://www.rahaoman.com/product/bonnel-spring-mattress/', 'Single bed. Regular Bonnell Divan Single Bed Set by Raha (Oman): upholstered divan bed base, headboard and Bonnell spring mattress, single size 90 x 190 cm.'),
  ('raha', 'Supreme Upholstered Single Bed Set 90x190', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 165.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/supreme-2.png', 'https://www.rahaoman.com/product/mattress-supreme-raha/', 'Single bed. Supreme Upholstered Single Bed Set by Raha (Oman): upholstered divan bed base, padded headboard and Supreme spring mattress, single size 90 x 190 cm.'),
  ('raha', 'Majestic Upholstered Single Bed Set 90x190', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 215.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/02-2-scaled.jpg', 'https://www.rahaoman.com/product/raha-majestic-mattress/', 'Single bed. Majestic Upholstered Single Bed Set by Raha (Oman): upholstered divan bed base, headboard and Majestic mattress, single size 90 x 190 cm.'),
  ('raha', 'Ahlam Divan King Bed Set 180x200', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 128.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/Ahlam-001.jpg', 'https://www.rahaoman.com/product/ahlam-mattress/', 'Double bed. Ahlam Divan King Bed Set by Raha (Oman): divan bed base, headboard and Ahlam spring mattress, king size 180 x 200 cm.'),
  ('raha', 'Supreme Upholstered King Bed Set 180x200', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 285.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/supreme-2.png', 'https://www.rahaoman.com/product/mattress-supreme-raha/', 'Double bed. Supreme Upholstered King Bed Set by Raha (Oman): upholstered divan bed base, headboard and Supreme spring mattress, king size 180 x 200 cm.'),
  ('raha', 'Majestic Hospitality King Bed Set 180x200', 'Raha Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 395.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/02-2-scaled.jpg', 'https://www.rahaoman.com/product/raha-majestic-mattress/', 'Double bed. Majestic Hospitality King Bed Set by Raha (Oman): heavy-duty hotel divan bed base, upholstered headboard and Majestic spring mattress, king size 180 x 200 cm.'),

  -- Cloud Nine by Raha Hospitality Bed Sets (Mid & High ranges)
  ('cloud-nine-by-raha', 'Forever Pocket-Spring Single Bed Set 100x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 225.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/raha-new-01.jpg', 'https://www.rahaoman.com/product/cloud-nine-forever/', 'Single bed. Forever Pocket-Spring Single Bed Set by Cloud Nine by Raha (Oman): hospitality divan bed base, upholstered headboard and pocket spring mattress, twin/single size 100 x 200 cm.'),
  ('cloud-nine-by-raha', 'Subtlety Upholstered Single Bed Set 100x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 265.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/01-Subtlety-1.jpg', 'https://www.rahaoman.com/product/subtlety-pockted-spring-mattress-32cm/', 'Single bed. Subtlety Upholstered Single Bed Set by Cloud Nine by Raha (Oman): hotel divan bed base, headboard and 32 cm pocket spring mattress, single size 100 x 200 cm.'),
  ('cloud-nine-by-raha', 'West-End 7-Star Hotel Single Bed Set 100x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'single-bed', 325.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/CloudNine-Westend-01-1-scaled.jpg', 'https://www.rahaoman.com/product/mattress-west-end-7-star-2/', 'Single bed. West-End 7-Star Hotel Single Bed Set by Cloud Nine by Raha (Oman): luxury hotel divan base, upholstered headboard and West-End pocket spring mattress, twin/single size 100 x 200 cm.'),
  ('cloud-nine-by-raha', 'West-End 7-Star Hotel King Bed Set 180x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 520.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/CloudNine-Westend-01-1-scaled.jpg', 'https://www.rahaoman.com/product/mattress-west-end-7-star-2/', 'Double bed. West-End 7-Star Hotel King Bed Set by Cloud Nine by Raha (Oman): luxury hospitality divan bed base, tufted headboard and West-End pocket spring mattress, king size 180 x 200 cm.'),
  ('cloud-nine-by-raha', 'Inner Peace Hospitality King Bed Set 180x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 595.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/01-InnerPeace-1.jpg', 'https://www.rahaoman.com/product/inner-peace-pockted-spring-mattress-32cm/', 'Double bed. Inner Peace Hospitality King Bed Set by Cloud Nine by Raha (Oman): hotel divan bed base, upholstered headboard and 32 cm pocket spring mattress, king size 180 x 200 cm.'),
  ('cloud-nine-by-raha', 'Passion Luxury Upholstered King Bed Set 180x200', 'Cloud Nine Beds', 'Bedroom', 'Beds', 'bedsAndAccommodation', 'double-bed', 650.00, 'https://www.rahaoman.com/wp-content/uploads/2024/09/01-Passion.jpg', 'https://www.rahaoman.com/product/passion-pockted-spring-mattress/', 'Double bed. Passion Luxury Upholstered King Bed Set by Cloud Nine by Raha (Oman): flagship luxury hotel divan bed base, upholstered headboard and Passion pocket spring mattress, king size 180 x 200 cm.'),

  -- Raha Oman Living / Hospitality Seating (live from rahaoman.com WooCommerce catalog)
  ('raha', 'Lusso Sofa Set', 'Raha Sofas', 'Furniture', 'Sofas', 'softSeating', 'sofa', 146.00, 'https://www.rahaoman.com/wp-content/uploads/2024/11/Sofa-Style-421-2-Seater.jpg', 'https://www.rahaoman.com/product/lusso-421-sofa-set-lusso-421-sofa-set/', 'Sofa. Lusso 2-Seater Sofa Set by Raha (Oman): upholstered living and hospitality sofa.'),
  ('raha', 'Calista Sofa Set', 'Raha Sofas', 'Furniture', 'Sofas', 'softSeating', 'sofa', 136.00, 'https://www.rahaoman.com/wp-content/uploads/2024/11/Sofa-Style-176-3-Seater-Edit.jpg', 'https://www.rahaoman.com/product/calista-176-sofa-set/', 'Sofa. Calista 3-Seater Sofa Set by Raha (Oman): upholstered living and hotel lounge sofa.'),
  ('raha', 'Azure Sofa Set', 'Raha Sofas', 'Furniture', 'Sofas', 'softSeating', 'sofa', 167.00, 'https://www.rahaoman.com/wp-content/uploads/2024/11/Sofa-Style-191-Set-1.jpg', 'https://www.rahaoman.com/product/azure-191-sofa-set/', 'Sofa. Azure Sofa Set by Raha (Oman): contemporary upholstered multi-seat sofa.'),
  ('raha', 'Velora Sofa Set', 'Raha Sofas', 'Furniture', 'Sofas', 'softSeating', 'sofa', 139.00, 'https://www.rahaoman.com/wp-content/uploads/2024/11/Sofa-Style-165-set.jpg.jpg', 'https://www.rahaoman.com/product/velora-165-sofa-set/', 'Sofa. Velora Sofa Set by Raha (Oman): modern upholstered sofa set.'),
  ('raha', 'Aura Sofa Set', 'Raha Sofas', 'Furniture', 'Sofas', 'softSeating', 'sofa', 120.00, 'https://www.rahaoman.com/wp-content/uploads/2024/11/Raha-Sofa-Style-max-525-3-Seater-Edit-1.jpg', 'https://www.rahaoman.com/product/aura-525-sofa-set/', 'Sofa. Aura 3-Seater Sofa Set by Raha (Oman): streamlined upholstered sofa.'),
  ('raha', 'Calm Haven Armchair', 'Raha Lounge Chairs', 'Furniture', 'Lounge Chairs', 'softSeating', 'armchair', 140.00, 'https://www.rahaoman.com/wp-content/uploads/2024/10/Raha-Sofa-Style-176-1.jpg', 'https://www.rahaoman.com/product/raha-classic-comfort-armchair/', 'Armchair. Calm Haven Chair by Raha (Oman): classic comfort upholstered armchair for bedrooms and lounges.'),
  ('raha', 'Azure Bliss Accent Chair', 'Raha Lounge Chairs', 'Furniture', 'Lounge Chairs', 'softSeating', 'armchair', 199.00, 'https://www.rahaoman.com/wp-content/uploads/2024/10/Raha-Style-437.jpg', 'https://www.rahaoman.com/product/raha-contemporary-accent-chair/', 'Armchair. Azure Bliss Chair by Raha (Oman): contemporary upholstered accent armchair.'),
  ('raha', 'Harmony Hotel Lounge Chair', 'Raha Lounge Chairs', 'Furniture', 'Lounge Chairs', 'softSeating', 'armchair', 150.00, 'https://www.rahaoman.com/wp-content/uploads/2024/10/Raha-Sofa-Style-Hotel-chair-1.jpg', 'https://www.rahaoman.com/product/raha-classic-two-tone-armchair/', 'Armchair. Harmony Hotel Chair by Raha (Oman): classic two-tone hospitality armchair for guest rooms.')
) as v(brand_slug, model, family, main_category, sub_category, archetype, item_type, price, image_url, official_url, description)
join public.catalog_brands b on b.slug = v.brand_slug
on conflict (brand_id, model_normalized) do update set
  model = excluded.model,
  family = excluded.family,
  main_category = excluded.main_category,
  sub_category = excluded.sub_category,
  archetype = excluded.archetype,
  description = excluded.description,
  price = excluded.price,
  currency = excluded.currency,
  price_source = excluded.price_source,
  image_url = excluded.image_url,
  source_image_url = excluded.source_image_url,
  official_url = excluded.official_url,
  verified = excluded.verified,
  source = excluded.source,
  item_type = excluded.item_type,
  item_tag_source = excluded.item_tag_source,
  updated_at = now();

-- 2. Compute product_tier per product based on real OMR-equivalent price bands
--    (so multi-range brands like Danube Home, Home Centre, Raha, Cloud Nine match Budget, Mid, and High).
with priced as (
  select
    p.id,
    b.slug as brand_slug,
    b.budget_tier as brand_tier,
    p.item_type,
    case
      when coalesce(p.price, 0) <= 0 then null
      else p.price * case upper(coalesce(p.currency, 'USD'))
        when 'OMR' then 1.0
        when 'USD' then 0.385
        when 'EUR' then 0.42
        when 'GBP' then 0.49
        when 'AED' then 0.105
        when 'SAR' then 0.103
        when 'QAR' then 0.106
        else 0.385
      end
    end as price_omr
  from public.catalog_products p
  join public.catalog_brands b on b.id = p.brand_id
)
update public.catalog_products cp
set product_tier = case
  when pr.price_omr is null then pr.brand_tier
  when pr.item_type = 'single-bed' then
    case when pr.price_omr < 130 then 'budgetary' when pr.price_omr <= 260 then 'mid' else 'high' end
  when pr.item_type in ('double-bed', 'bunk-bed') then
    case when pr.price_omr < 140 then 'budgetary' when pr.price_omr <= 300 then 'mid' else 'high' end
  when pr.item_type = 'mattress' then
    case when pr.price_omr < 125 then 'budgetary' when pr.price_omr <= 290 then 'mid' else 'high' end
  when pr.item_type = 'bedside-table' then
    case when pr.price_omr < 35 then 'budgetary' when pr.price_omr <= 75 then 'mid' else 'high' end
  when pr.item_type = 'dresser' then
    case when pr.price_omr < 105 then 'budgetary' when pr.price_omr <= 180 then 'mid' else 'high' end
  when pr.item_type = 'wardrobe' then
    case when pr.price_omr < 160 then 'budgetary' when pr.price_omr <= 350 then 'mid' else 'high' end
  when pr.brand_slug in ('danube-home', 'home-centre', 'raha', 'cloud-nine-by-raha') then
    case when pr.price_omr < 120 then 'budgetary' when pr.price_omr <= 280 then 'mid' else 'high' end
  else pr.brand_tier
end
from priced pr
where cp.id = pr.id;

-- 3. Sync public.brands JSONB for local bedroom brands with the expanded products + tiers
insert into public.brands (id, name, products, source, budget_tier, logo, updated_at)
select
  b.legacy_id,
  b.name,
  (
    select coalesce(jsonb_agg(jsonb_build_object(
      'brand', b.name,
      'model', p.model,
      'family', p.family,
      'mainCategory', p.main_category,
      'subCategory', p.sub_category,
      'archetype', p.archetype,
      'description', p.description,
      'imageUrl', p.image_url,
      'productUrl', p.official_url,
      'websiteUrl', p.official_url,
      'officialProductUrl', p.official_url,
      'price', p.price,
      'currency', p.currency,
      'priceSource', p.price_source,
      'verified', p.verified,
      'source', p.source,
      'itemType', p.item_type,
      'productTier', p.product_tier
    ) order by p.model), '[]'::jsonb)
    from public.catalog_products p
    where p.brand_id = b.id
  ),
  b.origin,
  b.budget_tier,
  b.logo_url,
  now()
from public.catalog_brands b
where b.slug in ('raha', 'cloud-nine-by-raha', 'danube-home', 'home-centre')
on conflict (id) do update set
  name = excluded.name,
  products = excluded.products,
  source = excluded.source,
  budget_tier = excluded.budget_tier,
  logo = excluded.logo,
  updated_at = now();

-- 4. Populate URL-based CC0 .glb model URLs (pointing to BOQ Flow's self-contained GLB endpoint)
update public.catalog_products
set model_glb_url = case
  when item_type = 'task-chair' then 'https://boqv-2.vercel.app/api/models/glb/modern_arm_chair_01.glb'
  when item_type in ('armchair', 'lounger') then 'https://boqv-2.vercel.app/api/models/glb/mid_century_lounge_chair.glb'
  when item_type in ('chair', 'dining-chair', 'auditorium-seat') then 'https://boqv-2.vercel.app/api/models/glb/dining_chair_02.glb'
  when item_type = 'stool' then 'https://boqv-2.vercel.app/api/models/glb/bar_chair_round_01.glb'
  when item_type in ('bench', 'booth') then 'https://boqv-2.vercel.app/api/models/glb/painted_wooden_bench.glb'
  when item_type = 'pouf' then 'https://boqv-2.vercel.app/api/models/glb/Ottoman_01.glb'
  when item_type in ('sofa', 'l-sofa') then 'https://boqv-2.vercel.app/api/models/glb/Sofa_01.glb'
  when item_type in ('desk', 'l-desk', 'workstation', 'reception-desk', 'desk-return') then 'https://boqv-2.vercel.app/api/models/glb/metal_office_desk.glb'
  when item_type in ('meeting-table', 'dining-table', 'table') and item_shape = 'round' then 'https://boqv-2.vercel.app/api/models/glb/round_wooden_table_01.glb'
  when item_type in ('meeting-table', 'dining-table', 'table', 'bar-table') then 'https://boqv-2.vercel.app/api/models/glb/dining_table.glb'
  when item_type = 'coffee-table' and item_shape = 'round' then 'https://boqv-2.vercel.app/api/models/glb/coffee_table_round_01.glb'
  when item_type = 'coffee-table' then 'https://boqv-2.vercel.app/api/models/glb/modern_coffee_table_01.glb'
  when item_type in ('side-table', 'console-table') then 'https://boqv-2.vercel.app/api/models/glb/side_table_01.glb'
  when item_type = 'bedside-table' then 'https://boqv-2.vercel.app/api/models/glb/ClassicNightstand_01.glb'
  when item_type in ('single-bed', 'mattress') then 'https://boqv-2.vercel.app/api/models/glb/vintage_day_bed.glb'
  when item_type in ('double-bed', 'bunk-bed') then 'https://boqv-2.vercel.app/api/models/glb/GothicBed_01.glb'
  when item_type in ('wardrobe', 'locker', 'cabinet', 'storage') then 'https://boqv-2.vercel.app/api/models/glb/modern_wooden_cabinet.glb'
  when item_type in ('credenza', 'dresser') then 'https://boqv-2.vercel.app/api/models/glb/chinese_commode.glb'
  when item_type in ('pedestal', 'filing') then 'https://boqv-2.vercel.app/api/models/glb/drawer_cabinet.glb'
  when item_type = 'shelving' then 'https://boqv-2.vercel.app/api/models/glb/steel_frame_shelves_01.glb'
  when item_type in ('screen', 'partition', 'whiteboard', 'acoustic-panel') then 'https://boqv-2.vercel.app/api/models/glb/chinese_screen_panels.glb'
  when item_type = 'plant' then 'https://boqv-2.vercel.app/api/models/glb/pachira_aquatica_01.glb'
  when item_type = 'lamp' then 'https://boqv-2.vercel.app/api/models/glb/modern_ceiling_lamp_01.glb'
  when item_type = 'mirror' then 'https://boqv-2.vercel.app/api/models/glb/ornate_mirror_01.glb'
  else null
end
where model_glb_url is null and item_type is not null;

update public.fabrication_catalog
set model_glb_url = case
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(reception|counter|kiosk|desk|workstation)' then 'https://boqv-2.vercel.app/api/models/glb/metal_office_desk.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(banquette|bench|booth|seating)' then 'https://boqv-2.vercel.app/api/models/glb/painted_wooden_bench.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(wardrobe|cabinet|locker|kitchen|pantry|vanity)' then 'https://boqv-2.vercel.app/api/models/glb/modern_wooden_cabinet.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(credenza|sideboard|tv)' then 'https://boqv-2.vercel.app/api/models/glb/chinese_commode.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(shelf|shelving|bookcase|rack)' then 'https://boqv-2.vercel.app/api/models/glb/steel_frame_shelves_01.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(screen|partition|slat|divider)' then 'https://boqv-2.vercel.app/api/models/glb/chinese_screen_panels.glb'
  when lower(coalesce(design_build_kind, '') || ' ' || coalesce(sub_category, '') || ' ' || coalesce(name, '')) ~ '(table|island)' then 'https://boqv-2.vercel.app/api/models/glb/dining_table.glb'
  else 'https://boqv-2.vercel.app/api/models/glb/modern_wooden_cabinet.glb'
end
where model_glb_url is null;

-- 5. Update match_products_hybrid in place (using product-level product_tier instead of brand-level only)
create or replace function public.match_products_hybrid(
  query_embedding extensions.vector default null,
  query_text text default '',
  filter_tier text default null,
  filter_archetype text default null,
  filter_brand_slugs text[] default null,
  match_count integer default 8,
  filter_item_types text[] default null
)
returns table(
  product_id uuid, brand_name text, brand_slug text, brand_tier text, brand_logo text,
  model text, family text, main_category text, sub_category text, archetype text, description text, dimensions_mm text,
  price numeric, currency text, price_source text, image_url text, official_url text, verified boolean,
  cosine_sim double precision, fts_rank double precision, hybrid_score double precision,
  item_type text, item_shape text, item_seats numeric
)
language sql
stable
set search_path to 'public', 'extensions'
as $function$
  with q as (
    select nullif(trim(coalesce(query_text, '')), '') as qt
  ),
  candidates as (
    select
      p.id as product_id,
      b.name as brand_name,
      b.slug as brand_slug,
      coalesce(p.product_tier, b.budget_tier) as brand_tier,
      b.logo_url as brand_logo,
      p.model,
      p.family,
      p.main_category,
      p.sub_category,
      p.archetype,
      p.description,
      p.dimensions_mm,
      p.price,
      p.currency,
      p.price_source,
      p.image_url,
      p.official_url,
      p.verified,
      p.item_type,
      p.item_shape,
      p.item_seats,
      (p.embedding is not null) as has_embedding,
      case when p.embedding is not null and query_embedding is not null
           then greatest(0.0::double precision, (1.0 - (p.embedding <=> query_embedding))::double precision)
           else 0.0::double precision end as cosine_sim,
      case when q.qt is not null
           then ts_rank_cd(p.tsv, websearch_to_tsquery('english', q.qt))::double precision
           else 0.0::double precision end as fts_rank,
      case when q.qt is not null
           then similarity(p.model_normalized, lower(q.qt))::double precision
           else 0.0::double precision end as trgm_sim
    from public.catalog_products p
    join public.catalog_brands b on b.id = p.brand_id
    cross join q
    where b.status = 'verified'
      and (filter_tier is null or coalesce(p.product_tier, b.budget_tier) = filter_tier)
      and (filter_archetype is null or p.archetype = filter_archetype)
      and (filter_brand_slugs is null or cardinality(filter_brand_slugs) = 0 or b.slug = any(filter_brand_slugs))
      and (filter_item_types is null or cardinality(filter_item_types) = 0 or p.item_type = any(filter_item_types))
  )
  select
    product_id, brand_name, brand_slug, brand_tier, brand_logo,
    model, family, main_category, sub_category, archetype, description, dimensions_mm,
    price, currency, price_source, image_url, official_url, verified,
    cosine_sim::double precision,
    fts_rank::double precision,
    (
      case when query_embedding is not null and has_embedding
        then (0.60 * cosine_sim + 0.25 * least(1.0::double precision, fts_rank + trgm_sim) + 0.15 * case when verified then 1.0 else 0.2 end)
        else (0.75 * least(1.0::double precision, fts_rank * 2.0 + trgm_sim) + 0.25 * case when verified then 1.0 else 0.2 end)
      end
    )::double precision as hybrid_score,
    item_type, item_shape, item_seats
  from candidates
  order by hybrid_score desc, verified desc, price desc
  limit greatest(1, least(match_count, 50));
$function$;

grant execute on function public.match_products_hybrid(extensions.vector, text, text, text, text[], integer, text[]) to anon, authenticated, service_role;

-- 6. Harden public.scanner_digests privacy so subscriber recipients/webhooks cannot be read via anon PostgREST
alter policy "Public read scanner_digests" on public.scanner_digests using (false);
