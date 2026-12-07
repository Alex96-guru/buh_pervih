-- Prices approved by Olga. Existing orders keep their stored price snapshots.
-- USN changes apply only to the "income" variant; "income minus expenses" stays unchanged.
UPDATE services
   SET price = CASE slug
     WHEN 'zayavlenie-na-patent' THEN '1 000 ₽'
     WHEN 'umenshenie-naloga-po-patentu' THEN '1 000 ₽'
     WHEN 'uvedomlenie-usn-dohody' THEN '1 000 ₽'
     WHEN 'deklaraciya-usn-dohody' THEN '2 000 ₽'
     WHEN 'nulevaya-usn-dohody' THEN '700 ₽'
     WHEN 'zakrytie-ip' THEN '700 ₽'
     WHEN '3-ndfl-prodazha' THEN '900 ₽'
     WHEN '3-ndfl-standartnye-vychety' THEN '900 ₽'
     WHEN '3-ndfl-socialnye-vychety' THEN '900 ₽'
     WHEN '3-ndfl-imushchestvennyj-vychet' THEN '900 ₽'
   END
 WHERE kind = 'service'
   AND slug IN (
     'zayavlenie-na-patent',
     'umenshenie-naloga-po-patentu',
     'uvedomlenie-usn-dohody',
     'deklaraciya-usn-dohody',
     'nulevaya-usn-dohody',
     'zakrytie-ip',
     '3-ndfl-prodazha',
     '3-ndfl-standartnye-vychety',
     '3-ndfl-socialnye-vychety',
     '3-ndfl-imushchestvennyj-vychet'
   );
