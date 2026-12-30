@echo off
rem 在 Windows 专业版或企业版上验第二个桌面。会请求管理员权限，中途弹出的 Windows 登录框由你自己输密码。
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -STA -NoExit -ExecutionPolicy Bypass -File \"%~dp0probe.ps1\" -KeepRendering'"
