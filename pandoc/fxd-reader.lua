-- Pandoc custom reader: .fxd → Pandoc AST
-- Usage: pandoc document.fxd -f fxd-reader.lua -t html -o out.html
-- Requires: pandoc >= 3.0, node on PATH, unpack-json.mjs alongside this file

local function script_dir()
  local src = debug.getinfo(1, "S").source
  if src:sub(1, 1) == "@" then src = src:sub(2) end
  return (src:match("(.*/)") or src:match("(.*\\)")) or "."
end

local function node_attr(id, classes)
  local a = { id = id or "" }
  if classes and #classes > 0 then
    a.class = table.concat(classes, " ")
  end
  return a
end

local function collect_footnotes(nodes)
  local map = {}
  for _, n in ipairs(nodes or {}) do
    if n.type == "footnote" then
      map[n.id] = n.content
    end
  end
  return map
end

local function runs_to_inlines(runs, footnotes)
  local out = {}
  if not runs then return out end
  for _, r in ipairs(runs) do
    if r.type == "text" then
      local t = r.text or ""
      if r.weight == 700 or r.italic or r.code then
        local el = pandoc.Str(t)
        if r.weight == 700 then el = pandoc.Strong({el}) end
        if r.italic then el = pandoc.Emph({el}) end
        if r.code then el = pandoc.Code(t, {}) end
        table.insert(out, el)
      else
        table.insert(out, pandoc.Str(t))
      end
    elseif r.type == "link" then
      table.insert(out, pandoc.Link(r.text or r.href or "", r.href or ""))
    elseif r.type == "math" then
      table.insert(out, pandoc.Math(pandoc.MathInline, r.tex or ""))
    elseif r.type == "ref" then
      local tgt = r.target or ""
      table.insert(out, pandoc.Link(r.text or tgt, "#" .. tgt, "", node_attr(tgt)))
    elseif r.type == "footnoteMarker" then
      local tgt = r.target or ""
      local body = footnotes and footnotes[tgt]
      if body then
        table.insert(out, pandoc.Note({pandoc.Para(runs_to_inlines(body, footnotes))}))
      else
        table.insert(out, pandoc.Note({pandoc.Para({pandoc.Str("*")})}))
      end
    elseif r.type == "break" then
      table.insert(out, pandoc.LineBreak())
    end
  end
  return out
end

local function cell_value(row, col)
  local cell = row[col.id] or {}
  if cell.value ~= nil then return tostring(cell.value) end
  if cell.formula then return cell.formula end
  return ""
end

local function dataset_to_table(n, ds)
  if not (ds and ds.columns and ds.rows) then return nil end
  local colspecs = {}
  for _ in ipairs(ds.columns) do
    table.insert(colspecs, { pandoc.AlignDefault, pandoc.ColWidthDefault })
  end
  local header_cells = {}
  for i, c in ipairs(ds.columns) do
    table.insert(header_cells, pandoc.Cell(c.name or c.id or ("Col" .. i)))
  end
  local head = pandoc.TableHead({ pandoc.Row(header_cells) })
  local body_rows = {}
  for _, row in ipairs(ds.rows) do
    local cells = {}
    for _, c in ipairs(ds.columns) do
      table.insert(cells, pandoc.Cell(cell_value(row, c)))
    end
    table.insert(body_rows, pandoc.Row(cells))
  end
  local bodies = { { attr = {}, body = body_rows, head = {}, row_head_columns = 0 } }
  local caption = pandoc.Caption()
  return pandoc.Table(caption, colspecs, head, bodies, pandoc.TableFoot(), node_attr(n.id))
end

local function node_to_blocks(n, datasets, footnotes)
  local blocks = {}
  if n.type == "heading" then
    table.insert(blocks, pandoc.Header(
      n.level or 1,
      runs_to_inlines(n.content, footnotes),
      node_attr(n.id)
    ))
    if n.children then
      for _, c in ipairs(n.children) do
        for _, b in ipairs(node_to_blocks(c, datasets, footnotes)) do
          table.insert(blocks, b)
        end
      end
    end
  elseif n.type == "paragraph" then
    table.insert(blocks, pandoc.Para(runs_to_inlines(n.content, footnotes)))
  elseif n.type == "codeblock" then
    local classes = n.lang and { n.lang } or {}
    table.insert(blocks, pandoc.CodeBlock(n.text or "", node_attr(n.id, classes)))
  elseif n.type == "list" then
    local items = {}
    for _, it in ipairs(n.items or {}) do
      table.insert(items, { pandoc.Plain(runs_to_inlines(it, footnotes)) })
    end
    if n.ordered then
      table.insert(blocks, pandoc.OrderedList(items, pandoc.ListAttributes(
        1, pandoc.Decimal, pandoc.Period
      )))
    else
      table.insert(blocks, pandoc.BulletList(items))
    end
  elseif n.type == "image" then
    table.insert(blocks, pandoc.Para({
      pandoc.Image(n.alt or "", n.src or "", "", node_attr(n.id))
    }))
  elseif n.type == "table" then
    local ds = datasets and datasets[n.dataset]
    local tbl = dataset_to_table(n, ds)
    if tbl then table.insert(blocks, tbl) end
  elseif n.type == "footnote" then
    -- body footnotes are inlined via markers; skip standalone nodes
  elseif n.type == "figure" and n.content then
    for _, b in ipairs(node_to_blocks(n.content, datasets, footnotes)) do
      table.insert(blocks, b)
    end
    if n.caption then
      table.insert(blocks, pandoc.Para(runs_to_inlines(n.caption, footnotes)))
    end
  end
  return blocks
end

function ByteStringReader(input, opts)
  local tmp_in = os.tmpname() .. ".fxd"
  local f = io.open(tmp_in, "wb")
  f:write(input)
  f:close()

  local unpack_script = script_dir() .. "unpack-json.mjs"
  local tmp_json = os.tmpname() .. ".json"
  local cmd = string.format('node "%s" "%s" > "%s"', unpack_script, tmp_in, tmp_json)
  local ok = os.execute(cmd)
  os.remove(tmp_in)
  if not ok then error("fxd-reader: unpack-json.mjs failed") end

  local jf = io.open(tmp_json, "r")
  local json_text = jf:read("*a")
  jf:close()
  os.remove(tmp_json)

  local model = pandoc.json.decode(json_text)
  local nodes = model.nodes or {}
  local datasets = model.datasets or {}
  local footnotes = collect_footnotes(nodes)
  local blocks = {}
  for _, n in ipairs(nodes) do
    if n.type ~= "footnote" then
      for _, b in ipairs(node_to_blocks(n, datasets, footnotes)) do
        table.insert(blocks, b)
      end
    end
  end

  local meta = {}
  if model.meta then
    if model.meta.title then meta.title = pandoc.MetaString(model.meta.title) end
    if model.meta.language then meta.lang = pandoc.MetaString(model.meta.language) end
    if model.meta.authors and type(model.meta.authors) == "table" then
      local authors = {}
      for _, a in ipairs(model.meta.authors) do
        table.insert(authors, pandoc.MetaString(a))
      end
      meta.author = pandoc.MetaList(authors)
    end
  end

  return pandoc.Pandoc(blocks, meta)
end
