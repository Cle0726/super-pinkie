@echo off
rem Windows Pro/Enterprise only. Asks for admin rights; type your own password into the Windows sign-in box.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -STA -NoExit -ExecutionPolicy Bypass -File \"%~dp0probe.ps1\" -KeepRendering'"
