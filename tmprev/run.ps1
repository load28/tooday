Get-CimInstance Win32_OperatingSystem | Select-Object Caption, BuildNumber | Format-List
Get-ChildItem C:\Windows\System32\IME\IMEKR -ErrorAction SilentlyContinue | Select-Object Name | Format-Table
$l = New-WinUserLanguageList en-US
$l.Add('ko-KR')
Set-WinUserLanguageList $l -Force
Set-WinDefaultInputMethodOverride -InputTip '0412:{A028AE76-01B1-46C2-99C4-ACD9858AE02F}{B5FE1F02-D5F2-4445-9C03-C568F23C99A1}'
(Get-WinUserLanguageList) | Format-List LanguageTag, InputMethodTips
Add-Type -TypeDefinition (Get-Content -Raw tmprev/keys.cs) -OutputAssembly "$PWD\tmprev\keys.exe" -OutputType ConsoleApplication
node tmprev/run.mjs
