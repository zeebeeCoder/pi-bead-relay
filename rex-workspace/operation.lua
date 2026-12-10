-- The CLI selects the caller's session with -s REX_BLOCK, never the focused pane.
local a, session = rex.args, assert(rex.session_id, "no Rex session")
local terminal = "com.superlogical.terminal"
local host = assert(assert(rex.call("server.status")).host_id)

local function call(method, args)
  args = args or {}
  args.session_id = session
  return assert(rex.call(method, args))
end

local blocks, target = {}, nil
for _, b in ipairs(call("session.list_blocks").blocks) do
  if b.host_id == host then
    blocks[#blocks+1] = {block=b.block_id, window=b.window_id, label=b.label}
    if a.block == b.block_id then target = b end
  end
end
if a.op == "list" then return {session=session, blocks=blocks} end
if a.op ~= "open" then assert(target, "block outside local Rex session") end

if a.op == "open" or a.op == "split" then
  local localCreator = false
  for _, c in ipairs(assert(rex.call("block_creator.list")).creators) do
    if c.name == terminal then
      assert(c.host_id == host, "terminal creator is not local")
      localCreator = true
    end
  end
  assert(localCreator, "no local terminal creator")
  local shell = {flavor=terminal .. ".shell", label=a.label, options={shell="none", login=false,
    command=a.argv, cwd=a.cwd, exit={on_completion=false}}}
  local request = {focus=false, layout={block=shell}}
  local r, window
  if a.op == "open" then
    request.window_label = a.label or "Pi workspace"
    r = call("session.new_window", request)
    window = r.window_id
  else
    local d = a.direction or "right"
    request.anchor_id = a.block
    request.direction = (d == "above" or d == "below") and "vertical" or "horizontal"
    request.side = (d == "left" or d == "above") and "before" or "after"
    r = call("session.new_split", request)
    window = target.window_id
  end
  return {session=session, window=window, block=assert(r.block_ids[1])}
end

local function key(name)
  local ctrl = name == "ctrl_c"
  for _, action in ipairs({"press", "release"}) do
    local payload = {key=ctrl and "key_c" or name, mods=ctrl and "ctrl" or "", action=action,
      consumed_mods="", text="", unshifted_codepoint=ctrl and 99 or 0, composing=false}
    call("block.event", {block_id=a.block, event={type="key", payload=payload}})
  end
end

if a.op == "send" then
  if a.text then
    local r = call(terminal .. ".write", {block_id=a.block, args={data=a.text}})
    assert(r.bytes_written == #a.text, "incomplete write")
  end
  if a.key then key(a.key) end
  if a.enter then key("enter") end
  return {queued_bytes=#(a.text or ""), key=a.key, enter=a.enter}
elseif a.op == "read" then
  local fmt = call(terminal .. ".format", {block_id=a.block,
    args={format="text", trim=true, unwrap=true, max_bytes=a.maxBytes}})
  local output = fmt.content
  if fmt.id then
    local tail = call(terminal .. ".blob_read", {block_id=a.block, args={id=fmt.id,
      offset=math.max(0, fmt.total - a.maxBytes), max_bytes=math.min(49152, a.maxBytes * 6)}})
    assert(tail.eof, "incomplete terminal tail")
    -- Offset is in raw bytes, budget in JSON-encoded bytes. Drop a partial leading rune.
    output = tail.data:sub(-a.maxBytes):gsub("^[\128-\191]+", "")
  end
  assert(#output <= a.maxBytes, "terminal tail exceeds byte limit")
  return {process=call(terminal .. ".process", {block_id=a.block}), output=output,
    truncated=#output < (fmt.total or #output)}
elseif a.op == "close" then
  local r = call("block.close", {block_id=a.block, undoable=false})
  return {closed=r.block_id}
end
error("unknown operation")
