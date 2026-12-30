Add-Type -AssemblyName System.Windows.Forms
Set-Location -LiteralPath $PSScriptRoot
$form = New-Object Windows.Forms.Form
$form.Text = 'StockistFlow Cafe - Meta test connection'
$form.Width=540
$form.Height=210
$form.StartPosition='CenterScreen'
$label=New-Object Windows.Forms.Label
$label.SetBounds(15,12,490,45)
$label.Text='Temporary WhatsApp test token for StockistFlow Cafe only. Verify with Meta and save as Cloudflare Worker secret WA_TEST_TOKEN.'
$box=New-Object Windows.Forms.TextBox
$box.SetBounds(15,60,475,28)
$box.UseSystemPasswordChar=$true
$button=New-Object Windows.Forms.Button
$button.SetBounds(15,102,310,36)
$button.Text='Verify and connect to Cloudflare'
$button.DialogResult='OK'
$form.Controls.AddRange(@($label,$box,$button))
if ($form.ShowDialog() -ne 'OK') {exit 1}
$ErrorActionPreference='Stop'
$token=$box.Text.Trim()
$box.Clear()
$form.Dispose()
if ($token -notmatch '^[a-zA-Z0-9._-]{45,}$') {throw 'Invalid test token'}
$secrets=Get-Content -Raw ../data/cloud-secrets.json | ConvertFrom-Json
$sender=$secrets.WA_TEST_PHONE_ID
if ($sender -ne '1448566945017693'){throw 'Wrong sender'}
try {
 $result=Invoke-RestMethod -Uri "https://graph.facebook.com/v25.0/$($sender)?fields=id,display_phone_number" -Headers @{Authorization="Bearer $token"} -MaximumRedirection 0
} catch {throw 'Meta token verification failed'}
if ($result.id -ne $sender -or ($result.display_phone_number -replace '\D','') -ne '15552050515'){throw 'Wrong test sender'}
Write-Output 'Meta test sender confirmed'
$secrets | Add-Member -NotePropertyName WA_TEST_TOKEN -NotePropertyValue $token -Force
$tmp=Join-Path $env:LOCALAPPDATA ("Temp\stockistflow-"+[guid]::NewGuid()+".json")
try {
 [IO.File]::WriteAllText($tmp, ($secrets | ConvertTo-Json -Compress))
 cf deploy --prebuilt --secrets-file $tmp
 if ($LASTEXITCODE -ne 0){throw 'Failed deployment'}
} finally {Remove-Item -LiteralPath $tmp -Force}
