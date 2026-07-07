-- Pandoc custom writer: Pandoc AST -> FXD (.fxd zip container)
-- Usage: pandoc input.md -t fxd-writer.lua -o output.fxd
-- Requires: pandoc >= 3.0 (ByteStringWriter), node on PATH

local id_counter = 0
local function new_id(prefix)
  id_counter = id_counter + 1
  return (prefix or "n") .. "_" .. tostring(id_counter)
end

local function inlines_to_runs(inlines)
  local runs = {}
  for _, el in ipairs(inlines) do
    if el.t == "Str" then
      table.insert(runs, { type = "text", text = el.text })
    elseif el.t == "Space" then
      if #runs > 0 and runs[#runs].type == "text" then
        runs[#runs].text = runs[#runs].text .. " "
      else
        table.insert(runs, { type = "text", text = " " })
      end
    elseif el.t == "SoftBreak" or el.t == "LineBreak" then
      table.insert(runs, { type = "break" })
    elseif el.t == "Strong" then
      for _, r in ipairs(inlines_to_runs(el.content)) do
        if r.type == "text" then r.weight = 700 end
        table.insert(runs, r)
      end
    elseif el.t == "Emph" then
      for _, r in ipairs(inlines_to_runs(el.content)) do
        if r.type == "text" then r.italic = true end
        table.insert(runs, r)
      end
    elseif el.t == "Code" then
      table.insert(runs, { type = "text", text = el.text, code = true })
    elseif el.t == "Link" then
      local text = pandoc.utils.stringify(el.content)
      local href = el.target
      if type(href) == "table" then href = href[1] or "" end
      table.insert(runs, { type = "link", text = text, href = href })
    elseif el.t == "Math" then
      table.insert(runs, { type = "math", tex = el.text })
    elseif el.t == "Note" then
      -- inline footnotes become markers; footnote body collected separately
      local fn_id = new_id("fn")
      table.insert(runs, { type = "footnoteMarker", target = fn_id, _footnote = el })
    else
      local text = pandoc.utils.stringify({ el })
      if text ~= "" then table.insert(runs, { type = "text", text = text }) end
    end
  end
  return runs
end

-- pandoc.json.encode maps empty Lua tables to {} — use List for empty JSON arrays.
local function runs_json(inlines)
  local runs = inlines_to_runs(inlines or {})
  if #runs == 0 then return pandoc.List:new() end
  return runs
end

local function caption_long_to_runs(caption)
  if not caption or not caption.long then return pandoc.List:new() end
  local inlines = {}
  for _, block in ipairs(caption.long) do
    if block.t == "Plain" or block.t == "Para" then
      for _, el in ipairs(block.content) do table.insert(inlines, el) end
    else
      local text = pandoc.utils.stringify({ block })
      if text ~= "" then table.insert(inlines, pandoc.Str(text)) end
    end
  end
  return runs_json(inlines)
end

local footnotes = {}

local function block_to_nodes(block)
  local nodes = {}
  if block.t == "Header" then
    local id = (block.attr and block.attr.identifier ~= "") and block.attr.identifier or new_id("h")
    table.insert(nodes, {
      id = id, type = "heading", level = block.level,
      content = runs_json(block.content)
    })
  elseif block.t == "Para" then
    table.insert(nodes, {
      id = new_id("p"), type = "paragraph",
      content = runs_json(block.content)
    })
  elseif block.t == "CodeBlock" then
    local id = (block.attr and block.attr.identifier ~= "") and block.attr.identifier or new_id("cb")
    local node = { id = id, type = "codeblock", text = block.text }
    if block.attr and block.attr.classes and #block.attr.classes > 0 then
      node.lang = block.attr.classes[1]
    end
    table.insert(nodes, node)
  elseif block.t == "BulletList" or block.t == "OrderedList" then
    local items = {}
    local list_content = block.t == "OrderedList" and block.content[2] or block.content
    for _, item_blocks in ipairs(list_content) do
      local runs = {}
      for _, b in ipairs(item_blocks) do
        if b.t == "Para" or b.t == "Plain" then
          for _, r in ipairs(inlines_to_runs(b.content)) do table.insert(runs, r) end
        else
          local text = pandoc.utils.stringify({ b })
          if text ~= "" then table.insert(runs, { type = "text", text = text }) end
        end
      end
      if #runs == 0 then
        table.insert(items, pandoc.List:new())
      else
        table.insert(items, runs)
      end
    end
    table.insert(nodes, {
      id = new_id("ul"), type = "list",
      ordered = block.t == "OrderedList",
      items = items
    })
  elseif block.t == "Figure" then
    local inner = {}
    for _, b in ipairs(block.content) do
      for _, n in ipairs(block_to_nodes(b)) do table.insert(inner, n) end
    end
    if #inner > 0 then
      table.insert(nodes, {
        id = new_id("fig"), type = "figure",
        label = "",
        content = inner[1],
        caption = caption_long_to_runs(block.caption)
      })
    end
  elseif block.t == "Table" then
    local key = new_id("ds")
    local cols = {}
    local rows = {}
    local col_count = #block.colspecs
    for i = 1, col_count do
      table.insert(cols, { id = "c" .. i, name = "Col " .. i, type = "text" })
    end
    local function add_row(cells)
      local row = {}
      for i, cell in ipairs(cells) do
        local text = pandoc.utils.stringify(cell.contents)
        row["c" .. i] = { value = text }
      end
      if next(row) then table.insert(rows, row) end
    end
    if block.head and block.head.rows then
      for _, row in ipairs(block.head.rows) do add_row(row.cells) end
    end
    for _, body in ipairs(block.bodies or {}) do
      for _, row in ipairs(body.body or {}) do add_row(row.cells) end
    end
    local tbl_id = new_id("tbl")
    table.insert(nodes, {
      id = tbl_id, type = "table", dataset = key,
      caption = caption_long_to_runs(block.caption),
      _dataset = { columns = cols, rows = rows }
    })
  elseif block.t == "Div" or block.t == "BlockQuote" then
    for _, b in ipairs(block.content) do
      for _, n in ipairs(block_to_nodes(b)) do table.insert(nodes, n) end
    end
  elseif block.t == "HorizontalRule" then
    -- Marker paragraph: reader renders as <hr> (see RULE_PARA_MARKER in reader).
    table.insert(nodes, {
      id = new_id("hr"), type = "paragraph", align = "center",
      content = { { type = "text", text = "---" } }
    })
  end
  return nodes
end

local function collect_footnotes_from_runs(runs)
  local out = {}
  for _, r in ipairs(runs) do
    if r._footnote then
      local fn_id = r.target
      local body = {}
      for _, b in ipairs(r._footnote.content) do
        if b.t == "Para" then
          for _, fr in ipairs(inlines_to_runs(b.content)) do table.insert(body, fr) end
        end
      end
      table.insert(out, { id = fn_id, type = "footnote", content = body })
      r._footnote = nil
    end
  end
  return out
end

function ByteStringWriter(doc, opts)
  local docMeta = doc.meta or {}
  local title = pandoc.utils.stringify(docMeta.title or "Untitled")
  local authors = {}
  if docMeta.author then
    if type(docMeta.author) == "table" and docMeta.author.t == "MetaList" then
      for _, a in ipairs(docMeta.author) do table.insert(authors, pandoc.utils.stringify(a)) end
    else
      table.insert(authors, pandoc.utils.stringify(docMeta.author))
    end
  end

  local nodes = {}
  local datasets = {}
  for _, block in ipairs(doc.blocks) do
    local block_nodes = block_to_nodes(block)
    for _, n in ipairs(block_nodes) do
      if n._dataset then
        datasets[n.dataset] = n._dataset
        n._dataset = nil
      end
      if n.content then
        for _, fn in ipairs(collect_footnotes_from_runs(n.content)) do
          table.insert(footnotes, fn)
        end
      end
      table.insert(nodes, n)
    end
  end
  for _, fn in ipairs(footnotes) do table.insert(nodes, fn) end

  local fxdMeta = {
    title = title,
    language = pandoc.utils.stringify(docMeta.lang or "en"),
    generator = "pandoc-fxd-writer/0.1",
  }
  if #authors > 0 then fxdMeta.authors = authors end

  local model = {
    version = "1.0",
    profile = "FXD-Core",
    engine = "0.1.0",
    meta = fxdMeta,
    page = {
      width = 612, height = 792, unit = "pt",
      margins = { top = 72, right = 72, bottom = 72, left = 72 }
    },
    styles = { tokens = {}, typeScale = {} },
    nodes = nodes,
  }
  if next(datasets) then model.datasets = datasets end

  local function script_dir()
    local src = debug.getinfo(1, "S").source
    if src:sub(1, 1) == "@" then src = src:sub(2) end
    return (src:match("(.*/)") or src:match("(.*\\)")) or "."
  end

  local pack_script = script_dir() .. "pack-json.mjs"
  local tmp_json = os.tmpname() .. ".json"
  local tmp_fxd = os.tmpname() .. ".fxd"

  local f = io.open(tmp_json, "w")
  f:write(pandoc.json.encode(model))
  f:close()

  local cmd = string.format('node "%s" "%s" -o "%s"', pack_script, tmp_json, tmp_fxd)
  local ok = os.execute(cmd)
  if not ok then
    io.stderr:write("fxd-writer: pack-json.mjs failed\n")
    os.exit(1)
  end

  local inf = io.open(tmp_fxd, "rb")
  local bytes = inf:read("*a")
  inf:close()
  os.remove(tmp_json)
  os.remove(tmp_fxd)

  return bytes
end
