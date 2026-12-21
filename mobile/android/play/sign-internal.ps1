param([Parameter(Mandatory)][string]$Bundle,[Parameter(Mandatory)][string]$Bundletool,[string]$KeyFolder,[switch]$CheckOnly,[switch]$ExistingMember,[switch]$CapacitorMember)
$ErrorActionPreference='Stop'
if($ExistingMember -and $CapacitorMember){throw 'Choose one release mode'}
$id='app.rokafa.anytime'
$activity='app.rokafa.anytime.TodayActivity'
$assets=@('base/assets/today.json')
if(!$CheckOnly -and !$KeyFolder){$KeyFolder=Join-Path $env:LOCALAPPDATA "HyosanL\PlaySigning\$id"}
$Bundle=(Resolve-Path -LiteralPath $Bundle).Path
$Bundletool=(Resolve-Path -LiteralPath $Bundletool).Path
if((Get-FileHash $Bundletool).Hash -ne 'A099CFA1543F55593BC2ED16A70A7C67FE54B1747BB7301F37FDFD6D91028E29'){throw 'Expected bundletool 1.18.3'}
$pin=Join-Path $PSScriptRoot 'certificate.sha256'
$java=Join-Path $env:JAVA_HOME 'bin/java'
$sign=Join-Path $env:JAVA_HOME 'bin/jarsigner'
function Assert-InternalBundle([string]$path){
 $manifest=& $java -jar $Bundletool dump manifest "--bundle=$path" --module=base
 if($LASTEXITCODE){throw 'Invalid bundle'}
 $m=([xml]($manifest -join [Environment]::NewLine)).manifest
 $app=$m.application
 if($m.package -ne $id -or $m.versionCode -notmatch '^[1-9]\d*$' -or $app.debuggable -eq 'true' -or $app.testOnly -eq 'true' -or $app.allowBackup -ne 'false' -or $app.usesCleartextTraffic -ne 'false'){throw 'Unexpected manifest'}
 $permissions=@($m.'uses-permission' | Where-Object {$_} | ForEach-Object {$_.name})
 foreach($p in $permissions){if($p -notin @("$id.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")){throw "Unexpected permission $p"}}
 $launch=@($app.activity|Where-Object {$_.'intent-filter'.category.name -contains 'android.intent.category.LAUNCHER'})
 if($launch.Count -ne 1 -or $launch[0].name -ne $activity){throw 'Wrong launcher'}
 $zip=[System.IO.Compression.ZipFile]::OpenRead($path)
 try{
  $actual=@($zip.Entries.FullName|Where-Object {$_ -like 'base/assets/*' -and !$_.EndsWith('/')})
  if((($actual|Sort-Object) -join ',') -cne (($assets|Sort-Object) -join ',')){throw "Unexpected assets $actual"}
 }finally{$zip.Dispose()}
 Write-Output "$id $($m.versionCode) $($m.versionName) $activity $permissions $actual"
}
if ($CapacitorMember) {
  & "$PSScriptRoot/check-capacitor.ps1" -Bundle $Bundle -Bundletool $Bundletool -BeforeSigning
} elseif ($ExistingMember) {
  & "$PSScriptRoot/check-member.ps1" -Bundle $Bundle -Bundletool $Bundletool -ExistingMember -BeforeSigning
} else { Assert-InternalBundle $Bundle }
& $java -jar $Bundletool validate "--bundle=$Bundle" | Out-Null
if($LASTEXITCODE){throw 'Bundle validation failed'}
if($CheckOnly){return}
$dest=Join-Path (Split-Path $Bundle) "$id-signed.aab"
if(Test-Path $dest){throw 'Move the previous signed bundle to a safe location first'}
$store=Join-Path $KeyFolder 'upload.p12'
$pw=Join-Path $KeyFolder 'upload.dpapi'
if($IsWindows -and (Test-Path $pw)){
 $sec=Get-Content -LiteralPath $pw|ConvertTo-SecureString
}else{$sec=Read-Host -AsSecureString 'Upload keystore password'}
try{
 $env:PLAY_UPLOAD_PASS=[Net.NetworkCredential]::new('',$sec).Password
 & $sign -keystore $store -storepass:env PLAY_UPLOAD_PASS -signedjar $dest $Bundle upload
 if($LASTEXITCODE){throw 'Signing failed'}
}finally{Remove-Item Env:PLAY_UPLOAD_PASS -ErrorAction SilentlyContinue}
& $java (Join-Path $PSScriptRoot 'VerifyUpload.java') $dest $pin
if($LASTEXITCODE){throw 'Signed bundle verification failed'}
& $java -jar $Bundletool validate "--bundle=$dest" | Out-Null
if($LASTEXITCODE){throw 'Bundle validation failed'}
if ($CapacitorMember) {
  & "$PSScriptRoot/check-capacitor.ps1" -Bundle $dest -Bundletool $Bundletool
} elseif ($ExistingMember) {
  & "$PSScriptRoot/check-member.ps1" -Bundle $dest -Bundletool $Bundletool -ExistingMember
} else { Assert-InternalBundle $dest }
Write-Output "Validated $dest"
