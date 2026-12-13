-- Run the shipped script against the actual --args fields, never interpolated code.
local run = assert(loadstring(io.read("*a")))
local block, label = arg[1], arg[2]
local window = "window:11111111-2222-3333-4444-555512345678"
local default = "Window 12345678"

local function check(case, expected, writesExpected)
  local caller = {block_id=block, host_id="local"}
  local own = {window_id=window, label=default, layers={{blocks={caller}}}}
  local decoy = {window_id="window:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", label="Window eeeeeeee",
    layers={{blocks={{block_id="other", host_id="local"}}}}}
  local view = {windows={decoy,own}, active_window_id=decoy.window_id}
  local server = {host_id="local"}
  if case == "manual" then own.label = "My tab" end
  if case == "same" then own.label = label end
  if case == "foreign" then caller.host_id = "other" end
  if case == "missing host" then server.host_id, caller.host_id = nil, nil end
  if case == "empty host" then server.host_id, caller.host_id = "", "" end
  if case == "no windows" then view.windows = nil end
  if case == "no layers" then decoy.layers = nil end
  if case == "no blocks" then decoy.layers[1].blocks = nil end

  local writes = 0
  rex = {session_id="session", args={block=block, label=label}}
  function rex.call(method, a)
    if method == "server.status" then return server end
    assert(a.session_id == rex.session_id)
    if method == "session.view" then return view end
    writes = writes + 1
    assert(method == "session.set_window_label" and a.window_id == window and a.label == label)
    if case ~= "stale" then own.label = a.label end
    return {}
  end

  local ok, result = pcall(run)
  assert(writes == writesExpected, case .. ": unexpected writes: " .. writes)
  if expected then
    assert(ok and result.tab == expected, case .. ": " .. tostring(result))
  else
    assert(not ok, case .. ": expected failure")
  end
end

check("default", "named", 1)
check("manual", "preserved", 0)
check("same", "unchanged", 0)
check("foreign", nil, 0)
check("stale", nil, 1)
check("missing host", nil, 0)
check("empty host", nil, 0)
check("no windows", nil, 0)
check("no layers", "named", 1)
check("no blocks", "named", 1)
