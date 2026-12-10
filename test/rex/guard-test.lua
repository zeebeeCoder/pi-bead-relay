-- Run the shipped Lua against two synthetic sessions on the same host. A stubbed
-- mutation records its destination even if it's foreign: the guard must stop it.
local run = assert(loadfile("rex-workspace/operation.lua"))
local here, there = "session:here", "session:there"
local terminal = "com.superlogical.terminal"
local sessions = {
  [here]={{block_id="existing", label="user pane", window_id="w", host_id="local"},
          {block_id="remote", host_id="other host"}},
  [there]={{block_id="foreign", host_id="local"}},
}
local calls, foreground = {}, "shell"
local scrollback, process = "short", {foreground={pid=42, cwd="/tmp/warm"}}
rex = {session_id=here, call=function(method, r)
  if method == "server.status" then return {host_id="local"} end
  if method == "block_creator.list" then return {creators={{name=terminal,host_id="local"}}} end
  assert(r.session_id == here, "wrong session for " .. method)
  if method == "session.list_blocks" then return {blocks=sessions[r.session_id]} end
  calls[#calls+1] = {method=method, request=r, foreground=foreground}
  if method == terminal .. ".process" then assert(r.block_id == "existing"); return process end
  if method == terminal .. ".format" then
    local max = r.args.max_bytes
    return {id=#scrollback > max and 9 or nil, content=scrollback:sub(1, max), total=#scrollback}
  end
  if method == terminal .. ".blob_read" then
    local a = r.args
    assert(r.block_id == "existing" and a.id == 9)
    assert(a.offset == #scrollback - rex.args.maxBytes and a.max_bytes == math.min(49152, rex.args.maxBytes*6))
    return {data=scrollback:sub(a.offset+1), eof=true}
  end
  if method == terminal .. ".write" then return {bytes_written=#r.args.data} end
  if method == "block.event" then return {} end
  if method == "block.close" then return {block_id=r.block_id} end
  if method == "session.new_window" then return {block_ids={"tab-block"},window_id="new-tab"} end
  if method == "session.new_split" then return {block_ids={"split-block"},anchor_id=r.anchor_id} end
  error("unexpected RPC: " .. method)
end}

local function tool(op, args)
  rex.args = args or {}
  rex.args.op = op
  return run()
end

local listed = tool("list")
assert(listed.session == here and #listed.blocks == 1)
local b = listed.blocks[1]
assert(b.block == "existing" and b.window == "w" and b.label == "user pane")
local argv = {"sh", "-c", "literal $(test);", ""}
for _, d in ipairs({"open", "default", "right", "left", "above", "below"}) do
  local open = d == "open"
  local result = tool(open and "open" or "split", {block=not open and b.block or nil,
    argv=argv, cwd="/tmp", label="warm", direction=d ~= "default" and d or nil})
  local r = calls[#calls].request
  assert(r.focus == false and r.layout.block.label == "warm")
  local opt = r.layout.block.options
  assert(opt.command == argv and opt.cwd == "/tmp" and opt.shell == "none" and opt.login == false)
  assert(opt.exit.on_completion == false and result.session == here)
  if open then
    assert(result.block == "tab-block" and result.window == "new-tab")
  else
    assert(result.block == "split-block" and result.window == "w" and r.anchor_id == b.block)
    assert(r.direction == ((d == "above" or d == "below") and "vertical" or "horizontal"))
    assert(r.side == ((d == "above" or d == "left") and "before" or "after"))
  end
end

foreground = "interactive child"
calls = {}
local sent = tool("send", {block=b.block,text="snow: 雪",key="tab",enter=true})
assert(sent.queued_bytes == #"snow: 雪" and #calls == 5)
assert(calls[1].method == terminal .. ".write" and calls[1].request.args.data == "snow: 雪")
for i, call in ipairs(calls) do
  assert(call.request.block_id == b.block and call.foreground == foreground)
  if i > 1 then
    local ev = call.request.event
    assert(call.method == "block.event" and ev.type == "key")
    assert(ev.payload.key == (i <= 3 and "tab" or "enter"))
    assert(ev.payload.action == (i % 2 == 0 and "press" or "release"))
  end
end
for _, key in ipairs({"enter","tab","escape","backspace","ctrl_c","arrow_left","arrow_right","arrow_up","arrow_down"}) do
  calls = {}
  tool("send", {block=b.block,key=key})
  local press = calls[1].request.event.payload
  assert(#calls == 2 and press.key == (key == "ctrl_c" and "key_c" or key))
  assert(press.mods == (key == "ctrl_c" and "ctrl" or ""))
end

local read = tool("read", {block=b.block,maxBytes=6})
assert(read.output == scrollback and not read.truncated and read.process == process)
local suffix = string.rep('"', 8186) .. " TAIL"
scrollback = string.rep("old line\n", 1200) .. "雪" .. suffix
read = tool("read", {block=b.block,maxBytes=8192}) -- start offset lands inside 雪
assert(read.truncated and read.output == suffix and read.process.foreground.pid == 42)
assert(tool("close", {block=b.block}).closed == b.block and calls[#calls].request.undoable == false)
for _, block in ipairs({sessions[there][1].block_id, "remote", "absent"}) do
  for _, op in ipairs({"read", "send", "split", "close"}) do
    calls = {}
    local ok, err = pcall(tool, op, {block=block, text="forbidden"})
    assert(not ok and err:find("block outside local Rex session") and #calls == 0)
  end
end
