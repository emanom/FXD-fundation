-- Promote Word-style paragraphs to headings so FXD outline/index populate after DOCX import.
-- Applied via: pandoc --lua-filter=promote-headings.lua -M fxd-promote-cover=true

local function text_of(inlines)
  return pandoc.utils.stringify(inlines or {})
end

local function md_header(level, txt)
  txt = (txt or ""):match("^%s*(.-)%s*$") or ""
  if txt == "" then return nil end
  local doc = pandoc.read(string.rep("#", level) .. " " .. txt, "markdown")
  return doc.blocks[1]
end

local function meta_true(meta, key)
  local v = meta[key]
  if not v then return false end
  if v == true then return true end
  if type(v) == "table" and v.t == "MetaBool" then return v.c end
  if type(v) == "table" and v.t == "MetaString" then return v.c == "true" end
  return pandoc.utils.stringify(v) == "true"
end

local function style_name(el)
  if not el.attr then return "" end
  local a = el.attr.attributes or {}
  return a["custom-style"] or ""
end

local function class_set(el)
  local s = {}
  if el.classes then
    for _, c in ipairs(el.classes) do s[c:lower()] = true end
  end
  local st = style_name(el):lower()
  if st ~= "" then
    s[st:gsub("%s+", "")] = true
    s[st] = true
  end
  return s
end

local function heading_level_from_style(classes)
  if classes.title then return 1 end
  if classes.subtitle then return 2 end
  for i = 1, 6 do
    if classes["heading" .. i] then return i end
  end
  return nil
end

local function is_metadata_line(txt)
  return txt:match("^[%w][%w%s]+:") ~= nil
end

local function is_cover_candidate(txt)
  if txt == "" or is_metadata_line(txt) then return false end
  if #txt > 100 then return false end
  if txt:match("[.!?]") and #txt > 50 then return false end
  return true
end

local function level_from_numbered(text)
  local t = text:match("^%s*(.+)%s*$") or text
  if t:match("^%d+%.%d+%.%s+%S") then return 3 end
  if t:match("^%d+%.%s+%S") then return 2 end
  return nil
end

function Pandoc(doc)
  local enable_cover = meta_true(doc.meta, "fxd-promote-cover")
  local cover_slots = 0
  -- The cover page is only the leading run of short paragraphs (metadata lines may be
  -- interleaved). The first heading, table, list, code block or body-length paragraph ends it.
  local cover_open = true

  local function promote_para(el)
    local classes = class_set(el)
    local lvl = heading_level_from_style(classes)
    if lvl then cover_open = false; return md_header(lvl, text_of(el.content)) or el end

    local txt = text_of(el.content)
    lvl = level_from_numbered(txt)
    if lvl then cover_open = false; return md_header(lvl, txt) or el end

    if enable_cover and cover_open and cover_slots < 2 and is_cover_candidate(txt) then
      cover_slots = cover_slots + 1
      return md_header(cover_slots, txt) or el
    end
    if txt ~= "" and not is_metadata_line(txt) then cover_open = false end
    return el
  end

  local function promote_ordered_list(el)
    if #el.content ~= 1 then return el end
    local item = el.content[1]
    if #item ~= 1 then return el end
    local b = item[1]
    if b.t ~= "Plain" and b.t ~= "Para" then return el end
    local txt = text_of(b.content)
    local lvl = level_from_numbered(txt)
    if lvl then return md_header(lvl, txt) or el end
    if txt == "" or #txt > 100 or txt:match("\n") then return el end
    if txt:match("[.!?]$") and #txt > 40 then return el end
    if is_metadata_line(txt) then return el end
    if txt:match("^%u") then return md_header(2, txt) or el end
    return el
  end

  local function promote_div(el)
    local classes = class_set(el)
    local lvl = heading_level_from_style(classes)
    if not lvl or #el.content == 0 then return el end
    local first = el.content[1]
    if first.t == "Para" or first.t == "Plain" then
      return md_header(lvl, text_of(first.content)) or el
    end
    return el
  end

  local blocks = {}
  for _, block in ipairs(doc.blocks) do
    if block.t == "Para" then
      block = promote_para(block)
    else
      cover_open = false
      if block.t == "OrderedList" then
        block = promote_ordered_list(block)
      elseif block.t == "Div" then
        block = promote_div(block)
      end
    end
    table.insert(blocks, block)
  end
  doc.blocks = blocks
  return doc
end
