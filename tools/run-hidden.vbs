' Hidden launcher for the scheduled task: run node with no console window.
' ASCII only: wscript reads .vbs as ANSI unless the file carries a BOM,
' so UTF-8 Chinese comments break parsing and the script exits doing nothing.
Dim shell, fso, here, node, script
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
script = here & "\install-after-exit.cjs"
node = "C:\nvm4w\nodejs\node.exe"
If Not fso.FileExists(node) Then node = "node.exe"
If Not fso.FileExists(script) Then
  WScript.Quit 1
End If
shell.Run """" & node & """ """ & script & """", 0, False

