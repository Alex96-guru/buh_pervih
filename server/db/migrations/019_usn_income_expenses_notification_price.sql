-- Olga's clarification: only the quarterly notification starts at 1,000 RUB.
-- The annual USN income-minus-expenses declaration keeps its current price.
UPDATE services
   SET price = 'от 1 000 ₽'
 WHERE slug = 'uvedomlenie-usn-dohody-minus-rashody'
   AND kind = 'service';
