' Starts the Anime Slayer relay without a visible window.
' Put a shortcut to this file in shell:startup to keep it running after login.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c start-slayer-relay.bat", 0, False
