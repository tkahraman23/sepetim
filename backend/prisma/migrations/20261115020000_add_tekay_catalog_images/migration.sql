UPDATE "products" AS p
SET "image_url" = artwork.url, "updated_at" = CURRENT_TIMESTAMP
FROM (VALUES
    ('tam-yagli-sut-1-l', '/tekay/tam-yagli-sut-1-l.webp'),
    ('yogurt-1-kg', '/tekay/yogurt-1-kg.webp'),
    ('beyaz-peynir-500-g', '/tekay/beyaz-peynir-500-g.webp'),
    ('elma-1-kg', '/tekay/elma-1-kg.webp')
) AS artwork(slug, url)
WHERE p."slug" = artwork.slug AND p."image_url" IS NULL;
