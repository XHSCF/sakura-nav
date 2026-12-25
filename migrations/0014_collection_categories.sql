-- Keep the original private_type constraint and App Store metadata intact.
ALTER TABLE sites ADD COLUMN hidden_category_id TEXT;
UPDATE sites SET hidden_category_id = CASE WHEN hidden_collection_id='private-collection'
  THEN COALESCE(private_type, 'other') ELSE 'resource' END WHERE is_hidden=1;

UPDATE hidden_collections SET private_type_config_json =
  '[{"id":"all","name":"全部","icon":"fa-layer-group"},{"id":"resource","name":"资源","icon":"fa-folder-open"}]'
WHERE id='new-world' AND private_type_config_json='[]';

INSERT OR IGNORE INTO settings(key,value) VALUES
  ('public_all','{"id":"all","name":"全部站点","icon":"fa-layer-group"}');

UPDATE settings SET value=CAST(value AS INTEGER)+1, updated_at=CURRENT_TIMESTAMP
WHERE key='content_revision';
