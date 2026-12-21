# Offline only. This path never opens the upload keystore or submits an edit.
param([Parameter(Mandatory)][string]$Bundle,[Parameter(Mandatory)][string]$Bundletool,[switch]$Inspection,[switch]$ExistingMember,[switch]$BeforeSigning)
$ErrorActionPreference = 'Stop'
$id = 'app.rokafa.anytime'
if ((Get-FileHash $Bundletool).Hash -ne 'A099CFA1543F55593BC2ED16A70A7C67FE54B1747BB7301F37FDFD6D91028E29') { throw 'Expected bundletool 1.18.3' }
$java = Join-Path $env:JAVA_HOME 'bin/java'
& $java -jar $Bundletool validate "--bundle=$Bundle" | Out-Null
if ($LASTEXITCODE) { throw 'Bundle validation failed' }
$xml = & $java -jar $Bundletool dump manifest "--bundle=$Bundle" --module=base
if ($LASTEXITCODE) { throw 'Manifest unavailable' }
$m = ([xml]($xml -join [Environment]::NewLine)).manifest
$app = $m.application
if ($m.package -cne $id -or $m.versionCode -ne '5' -or $m.versionName -ne '1.0.0' -or $app.debuggable -eq 'true' -or $app.testOnly -eq 'true' -or $app.allowBackup -ne 'false' -or $app.usesCleartextTraffic -ne 'false') { throw 'Unexpected member identity or settings' }
$launch = @($app.activity | Where-Object { $_.'intent-filter'.category.name -contains 'android.intent.category.LAUNCHER' })
if ($launch.Count -ne 1 -or $launch[0].name -cne "$id.MemberActivity") { throw 'Unexpected member launcher' }
$allowed = @('android.permission.INTERNET','android.permission.ACCESS_COARSE_LOCATION','android.permission.ACCESS_FINE_LOCATION','android.permission.POST_NOTIFICATIONS','android.permission.ACCESS_NETWORK_STATE','android.permission.WAKE_LOCK','com.google.android.c2dm.permission.RECEIVE',"$id.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
if (Compare-Object $allowed @($m.'uses-permission'.name) -CaseSensitive) { throw 'Unexpected permissions' }
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Bundle).Path)
try {
    if ($zip.Entries.FullName -match '(^|/)today\.json$') { throw 'Preview fixture in member build' }
    if (($Inspection -or $BeforeSigning) -and ($zip.Entries.FullName -match '^META-INF/.*\.(RSA|DSA|EC)$')) { throw 'Signed inspection artifact' }
} finally { $zip.Dispose() }
$meta = @{}
foreach ($entry in $app.'meta-data') { $meta[$entry.name] = $entry.value }
if ($meta.firebase_messaging_auto_init_enabled -ne 'false' -or $meta.firebase_analytics_collection_enabled -ne 'false') { throw 'Automatic registration or analytics' }
if ($ExistingMember -and ($meta.memberFileOrigin -cne 'https://anytime.rokafa.app' -or $meta.memberFileOrigin -cne $env:ANYTIME_MEMBER_FILE_ORIGIN)) { throw 'Attachment origin mismatch' }
if ($ExistingMember -and $meta.memberMode -cne 'existing-v1') { throw 'Expected existing service mode' }
if (!$ExistingMember -and $meta.memberMode -cne 'native-v1') { throw 'Expected full service mode' }
if ($Inspection) {
    if ($meta.memberProject -or $meta.memberClient -or $meta.pushApp) { throw 'Unexpected member settings in inspection' }
    Write-Output 'Unsigned native inspection only. Do not sign or upload.'
    return
}
if ($env:ANYTIME_INSPECT_ONLY -eq 'YES') { throw 'Inspection mode not allowed' }
& node "$PSScriptRoot/../../release.mjs" android
if ($LASTEXITCODE -or !$meta.memberProject -or $meta.memberProject -cne $env:ANYTIME_MEMBER_PROJECT -or !$meta.memberClient -or $meta.memberClient -cne $env:ANYTIME_MEMBER_CLIENT -or !$meta.pushApp -or $meta.pushApp -cne $env:ANYTIME_ANDROID_FIREBASE_APP_ID) { throw 'Member settings missing or mismatched' }
if ($BeforeSigning) {
    if (!$ExistingMember -or $meta.memberProject -cne 'anytime-rokafa' -or $meta.pushApp -notmatch '^1:[0-9]+:android:[a-fA-F0-9]+$') { throw 'Existing member configuration required' }
    Write-Output 'Validated unsigned existing-service candidate.'
    return
}
& $java "$PSScriptRoot/VerifyUpload.java" $Bundle "$PSScriptRoot/certificate.sha256"
if ($LASTEXITCODE) { throw 'Unverified upload signature' }
Write-Output 'Signed member candidate only. Check server, track, version and tester separately.'
