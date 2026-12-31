if ($args[1] -eq 'legacy') { $k='HKCU:\Software\Microsoft\Input\TSF\Tsf3Override\{A028AE76-01B1-46C2-99C4-ACD9858AE02F}'; New-Item -Path $k -Force | Out-Null; New-ItemProperty -Path $k -Name NoTsf3Override2 -Value 1 -PropertyType DWord -Force | Out-Null; Get-ItemProperty $k | Format-List NoTsf3Override2 }
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, BuildNumber | Format-List
Get-ChildItem C:\Windows\System32\IME\IMEKR -ErrorAction SilentlyContinue | Select-Object Name | Format-Table
$l = New-WinUserLanguageList en-US
$l.Add('ko-KR')
Set-WinUserLanguageList $l -Force
Set-WinDefaultInputMethodOverride -InputTip '0412:{A028AE76-01B1-46C2-99C4-ACD9858AE02F}{B5FE1F02-D5F2-4445-9C03-C568F23C99A1}'
(Get-WinUserLanguageList) | Format-List LanguageTag, InputMethodTips
Add-Type -TypeDefinition (Get-Content -Raw tmprev/keys.cs) -OutputAssembly "$PWD\tmprev\keys.exe" -OutputType ConsoleApplication
node tmprev/run.mjs $args[0]
