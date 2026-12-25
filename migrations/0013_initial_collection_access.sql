-- Only initialize a newly seeded database. Never reset either collection on upgrade.
WITH fresh AS MATERIALIZED (
  SELECT 1
  WHERE EXISTS (SELECT 1 FROM settings WHERE key='content_revision' AND value='6')
    AND EXISTS (SELECT 1 FROM settings WHERE key='hidden_passphrase' AND value='开门')
    AND EXISTS (SELECT 1 FROM audit_logs WHERE action='seed' AND created_at >= datetime('now', '-1 hour'))
    AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE action <> 'seed')
    AND (SELECT COUNT(*) FROM sites) = 70
    AND NOT EXISTS (SELECT 1 FROM sites WHERE hidden_collection_id='private-collection')
    AND EXISTS (SELECT 1 FROM hidden_collections WHERE id='new-world' AND passphrase='开门' AND enabled=1)
    AND EXISTS (SELECT 1 FROM hidden_collections WHERE id='private-collection' AND passphrase='' AND enabled=0)
)
UPDATE hidden_collections
SET enabled=1, updated_at=CURRENT_TIMESTAMP,
    passphrase=CASE id
      WHEN 'new-world' THEN 'pbkdf2-sha256$100000$EsgPICsGweUz0PaavaxrxQ$5-81aNX_4qDXvX8BlhWNw14r95ZSExqh5skWUBL5fzU'
      WHEN 'private-collection' THEN 'pbkdf2-sha256$100000$HvvlxJcRBTgiY1UDoIG9xA$1YxSqfyFe1mV2j_qeFBhmlLEKBfX4xGECRjT57MnBa0'
    END
WHERE id IN ('new-world','private-collection') AND EXISTS (SELECT 1 FROM fresh);

UPDATE settings SET value=CAST(value AS INTEGER)+1, updated_at=CURRENT_TIMESTAMP
WHERE key='content_revision' AND changes()=2;
