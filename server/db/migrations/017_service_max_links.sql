-- Прямые ссылки на профили MAX для двух контактных услуг.
UPDATE services
SET specialist_max_url = 'https://web.max.ru/195130023'
WHERE slug = 'lk-nalogoplatelshchika' AND kind = 'service';

UPDATE services
SET specialist_max_url = 'https://web.max.ru/99416806'
WHERE kind = 'service' AND (
  slug = 'voinskii-uchet' OR lower(title) IN (
    'воинский учёт', 'воинский учет',
    'услуги по ведению воинского учёта', 'услуги по ведению воинского учета'
  )
);
