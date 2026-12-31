import Carbon
import Cocoa
func sources(_ all: Bool) -> [TISInputSource] { TISCreateInputSourceList(nil, all).takeRetainedValue() as! [TISInputSource] }
func id(_ s: TISInputSource) -> String { Unmanaged<CFString>.fromOpaque(TISGetInputSourceProperty(s, kTISPropertyInputSourceID)).takeUnretainedValue() as String }
func key(_ code: CGKeyCode, _ down: Bool, _ rep: Bool = false) {
  let e = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: code, keyDown: down)!
  if rep { e.setIntegerValueField(.keyboardEventAutorepeat, value: 1) }
  e.post(tap: .cghidEventTap)
}
for a in CommandLine.arguments.dropFirst() {
  let p = a.split(separator: ":").map(String.init)
  switch p[0] {
  case "korean":
    for s in sources(true) where ["com.apple.inputmethod.Korean", "com.apple.inputmethod.Korean.2SetKorean"].contains(id(s)) { print("enable", id(s), TISEnableInputSource(s)) }
    Thread.sleep(forTimeInterval: 1)
    for s in sources(false) where id(s) == "com.apple.inputmethod.Korean.2SetKorean" { print("select", TISSelectInputSource(s)) }
    Thread.sleep(forTimeInterval: 1)
    print("current", id(TISCopyCurrentKeyboardInputSource().takeRetainedValue()), "trusted", AXIsProcessTrusted(), "front", NSWorkspace.shared.frontmostApplication?.localizedName ?? "?")
  case "wait": Thread.sleep(forTimeInterval: Double(p[1])! / 1000)
  case "down": key(CGKeyCode(p[1])!, true)
  case "again": key(CGKeyCode(p[1])!, true, true)
  case "up": key(CGKeyCode(p[1])!, false)
  case "tap": key(CGKeyCode(p[1])!, true); Thread.sleep(forTimeInterval: 0.06); key(CGKeyCode(p[1])!, false); Thread.sleep(forTimeInterval: 0.06)
  default: break
  }
}
