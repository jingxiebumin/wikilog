ALTER TABLE wiki_pages ADD COLUMN deleted_at timestamptz;

CREATE INDEX wiki_pages_redirect_target_idx ON wiki_pages (redirect_to_page_id) WHERE state = 'merged' AND del_flag = false;

WITH RECURSIVE chains AS (
  SELECT page.id AS alias_id, target.id AS target_id, target.redirect_to_page_id, target.state
  FROM wiki_pages page
  JOIN wiki_pages target ON target.id = page.redirect_to_page_id
  WHERE page.state = 'merged' AND page.del_flag = false
  UNION ALL
  SELECT chains.alias_id, target.id, target.redirect_to_page_id, target.state
  FROM chains
  JOIN wiki_pages target ON target.id = chains.redirect_to_page_id
), terminals AS (
  SELECT DISTINCT ON (alias_id) alias_id, target_id
  FROM chains
  WHERE state = 'active'
  ORDER BY alias_id
)
UPDATE wiki_pages alias SET redirect_to_page_id = terminals.target_id
FROM terminals
WHERE alias.id = terminals.alias_id AND alias.redirect_to_page_id <> terminals.target_id;
