using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Keys {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint c, uint t);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string s, uint f);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  static void Key(ushort vk, bool up) {
    var i = new INPUT[1];
    i[0].type = 1;
    i[0].u.ki.vk = vk;
    i[0].u.ki.scan = (ushort)MapVirtualKey(vk, 0);
    i[0].u.ki.flags = up ? 2u : 0u;
    if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) != 1) Console.WriteLine("SendInput failed " + Marshal.GetLastWin32Error());
  }
  static string Title(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }
  public static void Main(string[] args) {
    foreach (var a in args) {
      var p = a.Split(':');
      if (p[0] == "wait") Thread.Sleep(int.Parse(p[1]));
      else if (p[0] == "down") Key(Convert.ToUInt16(p[1], 16), false);
      else if (p[0] == "up") Key(Convert.ToUInt16(p[1], 16), true);
      else if (p[0] == "tap") { Key(Convert.ToUInt16(p[1], 16), false); Thread.Sleep(60); Key(Convert.ToUInt16(p[1], 16), true); Thread.Sleep(60); }
      else if (p[0] == "front") {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => { if (Title(h).StartsWith(p[1])) { found = h; return false; } return true; }, IntPtr.Zero);
        ShowWindow(found, 3); SetForegroundWindow(found); Thread.Sleep(500);
        SetCursorPos(400, 450); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(300);
        PostMessage(found, 0x50, IntPtr.Zero, LoadKeyboardLayout("00000412", 1)); Thread.Sleep(700);
      }
      else if (p[0] == "info") { var h = GetForegroundWindow(); Console.WriteLine("front=" + Title(h) + " layout=" + GetKeyboardLayout(GetWindowThreadProcessId(h, IntPtr.Zero)).ToString("X")); }
    }
  }
}
