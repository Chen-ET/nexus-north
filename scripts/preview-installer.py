"""Open only the installer welcome page, capture it, then close the owned process."""
from pathlib import Path
import ctypes
from ctypes import wintypes
import subprocess
import time
from PIL import ImageGrab
root = Path(__file__).resolve().parent.parent
installer = root / 'release' / 'nexus-north-0.1.4-x64-setup.exe'
assert installer.is_file() and installer.parent == root / 'release'
user32 = ctypes.WinDLL('user32', use_last_error=True)
callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user32.EnumWindows.argtypes = [callback_type, wintypes.LPARAM]
user32.EnumChildWindows.argtypes = [wintypes.HWND, callback_type, wintypes.LPARAM]
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.IsWindowVisible.argtypes = [wintypes.HWND]

def text(hwnd):
    buffer = ctypes.create_unicode_buffer(2048)
    user32.GetWindowTextW(hwnd, buffer, len(buffer))
    return buffer.value

process = subprocess.Popen([str(installer)])
try:
    deadline = time.monotonic() + 15
    found = []
    while time.monotonic() < deadline:
        @callback_type
        def window_callback(hwnd, _):
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == process.pid and user32.IsWindowVisible(hwnd) and 'Nexus North' in text(hwnd):
                found.append(hwnd)
            return True
        user32.EnumWindows(window_callback, 0)
        if found:
            break
        time.sleep(.1)
    if not found:
        raise RuntimeError('No owned installer welcome window found')
    hwnd = found[0]
    labels = []
    @callback_type
    def child_callback(child, _):
        value = text(child)
        if value:
            labels.append(value)
        return True
    user32.EnumChildWindows(hwnd, child_callback, 0)
    assert any('欢迎使用 Nexus North' in label for label in labels), labels
    time.sleep(.3)
    destination = root / 'release' / 'installer-preview.png'
    ImageGrab.grab(window=hwnd).save(destination)
    print('INSTALLER_WELCOME_OK', text(hwnd), labels)
    print(destination)
finally:
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=10)
