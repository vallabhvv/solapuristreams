@echo off
rem Installs Solapuri Streams on a Samsung TV: connects, signs the app with the user's own Samsung certificate, installs, starts.
rem Needs Tizen Studio. Guide: https://github.com/vallabhvv/solapuristreams/blob/main/docs/install/samsung-tv.md
setlocal EnableExtensions DisableDelayedExpansion
title Solapuri Streams for Samsung TV
set "APPID=SlpStrms01.SolapuriStreams"
rem Samsung's tools fail without a message on folder names with spaces: work in one without.
set "WORK=%PUBLIC%\solapuri-tv"
set "FILE=SolapuriStreams.wgt"

echo.
echo   SOLAPURI STREAMS FOR SAMSUNG TV
echo   ===============================
echo.

rem ---- the app file: beside this helper, or in Downloads ----
set "APP="
for %%D in ("%~dp0." "%USERPROFILE%\Downloads") do if not defined APP for %%F in ("%%~D\SolapuriStreams-Samsung-TV*.wgt") do if exist "%%~F" set "APP=%%~F"
if not defined APP (
  echo   The app file is missing.
  echo   Download SolapuriStreams-Samsung-TV-unsigned.wgt and put it in the same folder as this helper.
  goto failed
)

rem ---- Samsung's tools ----
set "TS="
for %%D in ("%TIZEN_STUDIO%" "%SystemDrive%\tizen-studio" "%USERPROFILE%\tizen-studio" "D:\tizen-studio") do if not defined TS if exist "%%~D\tools\ide\bin\tizen.bat" set "TS=%%~D"
if not defined TS (
  echo   Tizen Studio was not found. In which folder did you install it?
  echo   Example: C:\tizen-studio
  set /p "TS=  Folder: "
)
if not exist "%TS%\tools\ide\bin\tizen.bat" (
  echo.
  echo   There is no Tizen Studio with "Web CLI" in that folder. Do step 1 of the guide, then start this helper again.
  goto failed
)
set "TIZEN=%TS%\tools\ide\bin\tizen.bat"
set "SDB=%TS%\tools\sdb"

rem ---- the TV ----
echo   STEP 1 of 3: connect to the TV
echo.
echo   The TV must be on, with Developer mode on (step 2 of the guide).
echo   You find the IP address of the TV in its network settings. Example: 192.168.1.25
echo.
set "IP="
set /p "IP=  IP address of the TV: "
if not defined IP goto noanswer
rem Only four numbers with dots go on to the tools. Checked in a file, so that nothing that was typed can run as a command.
if not exist "%WORK%" mkdir "%WORK%"
set IP > "%WORK%\ip.txt"
findstr /R /X /C:"IP=[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*" "%WORK%\ip.txt" >nul
if errorlevel 1 (
  echo.
  echo   This is not an IP address. It has four numbers with dots between them.
  goto failed
)
echo   Connecting...
call "%SDB%" connect %IP% >nul 2>&1
set "TV="
for /f "tokens=1,2,3" %%A in ('call "%SDB%" devices 2^>nul ^| findstr /B /C:"%IP%:"') do if /I "%%B"=="device" set "TV=%%C"
if not defined TV (
  echo.
  echo   The TV does not answer. Check these four things:
  echo    1. The TV is on and in the same network as this computer.
  echo    2. The IP address is right: %IP%
  echo    3. Developer mode is on, and the IP address you entered THERE is the one of THIS computer:
  for /f "tokens=2 delims=:" %%I in ('ipconfig ^| findstr /C:"IPv4"') do echo         %%I
  echo    4. You restarted the TV after that ^(hold the power button^).
  goto failed
)
echo   Connected: %TV%
echo.

rem ---- the certificate ----
echo   STEP 2 of 3: your Samsung certificate
echo.
call :profile
if defined PROFILE goto sign
echo   You do not have one yet. Make it now, only once:
echo.
echo    1. In the window that opens, click  +  then "Samsung", then "TV".
echo    2. Name: MyTV
echo    3. "Create a new author certificate": your name, a password, and sign in with your Samsung account.
echo    4. "Create a new distributor certificate": click  +  beside your TV.
echo    5. Click "Finish" and close the window.
echo.
if exist "%TS%\tools\certificate-manager\Certificate-manager.exe" (
  start "" "%TS%\tools\certificate-manager\Certificate-manager.exe"
) else (
  echo   Open it yourself: Start menu, Tizen Studio, Certificate Manager.
  echo.
)
echo   When you are finished, come back to this window.
pause
call :profile
if not defined PROFILE (
  echo.
  echo   There is still no certificate. Do step 3 of the guide, then start this helper again.
  goto failed
)

:sign
echo   Certificate: %PROFILE%
echo.
echo   STEP 3 of 3: install the app. This takes a minute...
if exist "%WORK%\signed" rmdir /s /q "%WORK%\signed"
copy /y "%APP%" "%WORK%\%FILE%" >nul
if errorlevel 1 (
  echo   The app file could not be copied to %WORK%.
  goto failed
)
call "%TIZEN%" package -t wgt -s "%PROFILE%" -o "%WORK%\signed" -- "%WORK%\%FILE%" > "%WORK%\log.txt" 2>&1
if not exist "%WORK%\signed\%FILE%" (
  echo.
  echo   The app could not be signed. If you do not know the password of your certificate any more, make a new one.
  goto details
)
call "%TIZEN%" install-permit -t "%TV%" -s "%PROFILE%" >> "%WORK%\log.txt" 2>&1
call "%TIZEN%" install -n %FILE% -t "%TV%" -- "%WORK%\signed" > "%WORK%\install.txt" 2>&1
type "%WORK%\install.txt" >> "%WORK%\log.txt"
set "OK="
findstr /I /C:"install completed" /C:"successfully installed" "%WORK%\install.txt" >nul && set "OK=1"
findstr /I /C:"install failed" /C:"failed to install" "%WORK%\install.txt" >nul && set "OK="
if not defined OK (
  echo.
  echo   The TV refused the app. The most common reasons:
  echo    - The certificate was made for another TV. Make a new distributor certificate with the ID of this TV.
  echo    - An older Solapuri Streams with another certificate is on the TV. Delete it on the TV first.
  goto details
)
call "%TIZEN%" run -p %APPID% -t "%TV%" >> "%WORK%\log.txt" 2>&1
echo.
echo   READY. Solapuri Streams is on your TV and starts now.
echo   You can close this window.
echo.
pause
exit /b 0

rem The active certificate profile, or else the first one. The list has a heading line; the active profile is marked with O.
:profile
set "PROFILE="
set "FIRST="
set "HEADING="
for /f "tokens=1,2" %%A in ('call "%TIZEN%" security-profiles list 2^>nul') do call :line "%%~A" "%%~B"
if not defined PROFILE set "PROFILE=%FIRST%"
exit /b 0
:line
if not defined HEADING (
  if "%~1"=="[Profile" set "HEADING=1"
  exit /b 0
)
if not defined FIRST set "FIRST=%~1"
if /I "%~2"=="O" set "PROFILE=%~1"
exit /b 0

:noanswer
echo.
echo   No address was entered.
goto failed

:details
echo.
echo   For someone who helps you, the details are in this file:
echo   %WORK%\log.txt
:failed
echo.
echo   Nothing was changed on the TV. You can start this helper again at any time.
echo.
pause
exit /b 1
