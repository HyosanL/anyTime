# Offline AAB inspection only. No keystore or publishing credentials required.
param(
    [Parameter(Mandatory)][string]$Bundle,
    [Parameter(Mandatory)][string]$Bundletool,
    [switch]$BeforeSigning
)
$ErrorActionPreference = 'Stop'
$id = 'app.rokafa.anytime'
$Bundle = (Resolve-Path -LiteralPath $Bundle).Path
$Bundletool = (Resolve-Path -LiteralPath $Bundletool).Path
if ((Get-FileHash -LiteralPath $Bundletool -Algorithm SHA256).Hash -ne 'A099CFA1543F55593BC2ED16A70A7C67FE54B1747BB7301F37FDFD6D91028E29') {
    throw 'Expected bundletool 1.18.3'
}
$java = Join-Path $env:JAVA_HOME 'bin/java'
& $java -jar $Bundletool validate "--bundle=$Bundle" | Out-Null
if ($LASTEXITCODE) { throw 'Bundle validation failed' }
$xml = & $java -jar $Bundletool dump manifest "--bundle=$Bundle" --module=base
if ($LASTEXITCODE) { throw 'Base manifest unavailable' }
[xml]$doc = $xml -join [Environment]::NewLine
$ns = [System.Xml.XmlNamespaceManager]::new($doc.NameTable)
$ns.AddNamespace('a', 'http://schemas.android.com/apk/res/android')
function Assert-CapacitorManifest([string]$XPath, [string]$Message) {
    if ($doc.SelectNodes($XPath, $ns).Count -ne 1) { throw $Message }
}
Assert-CapacitorManifest "/manifest[@package='$id' and @a:versionCode='27' and @a:versionName='1.0.0' and not(@a:versionCodeMajor)]" 'Unexpected app identity or version'
$app = '/manifest/application'
Assert-CapacitorManifest "$app[@a:allowBackup='false' and @a:usesCleartextTraffic='false' and not(@a:networkSecurityConfig) and not(@a:debuggable!='false') and not(@a:testOnly!='false')]" 'Unsafe release application settings'
$launcher = "$app/*[intent-filter[category[@a:name='android.intent.category.LAUNCHER']]]"
Assert-CapacitorManifest $launcher 'Expected exactly one launcher'
Assert-CapacitorManifest "$launcher[self::activity and @a:name='$id.MainActivity' and @a:exported='true' and intent-filter[action[@a:name='android.intent.action.MAIN'] and category[@a:name='android.intent.category.LAUNCHER']]]" 'Unexpected MainActivity'
Assert-CapacitorManifest "$app/receiver[@a:name='$id.TimeWidget' and @a:exported='false' and intent-filter/action[@a:name='android.appwidget.action.APPWIDGET_UPDATE'] and meta-data[@a:name='android.appwidget.provider' and @a:resource]]" 'Invalid TimeWidget'
$messaging = 'io.capawesome.capacitorjs.plugins.firebase.messaging'
Assert-CapacitorManifest "$app/service[@a:name='$messaging.MessagingService' and @a:exported='false' and intent-filter/action[@a:name='com.google.firebase.MESSAGING_EVENT']]" 'Invalid Firebase messaging service'
foreach ($flag in 'firebase_messaging_auto_init_enabled','firebase_analytics_collection_enabled') {
    Assert-CapacitorManifest "$app/meta-data[@a:name='$flag' and @a:value='false']" 'Automatic messaging or analytics enabled'
}

$allowed = @(
    'android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.POST_NOTIFICATIONS', 'android.permission.WAKE_LOCK',
    'android.permission.RECEIVE_BOOT_COMPLETED', 'android.permission.SCHEDULE_EXACT_ALARM',
    'android.permission.VIBRATE', 'android.permission.POST_PROMOTED_NOTIFICATIONS', 'com.google.android.c2dm.permission.RECEIVE',
    "$id.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
)
$actual = @($doc.SelectNodes("/manifest/*[starts-with(local-name(),'uses-permission')]") | ForEach-Object {
    $_.GetAttribute('name', $ns.LookupNamespace('a'))
})
$diff = Compare-Object -ReferenceObject $allowed -DifferenceObject $actual -CaseSensitive
if ($diff) {
    foreach ($change in $diff) {
        $kind = if ($change.SideIndicator -eq '=>') { 'Unexpected' } else { 'Missing' }
        Write-Warning "$kind permission $($change.InputObject)"
    }
    throw 'Capacitor permission mismatch'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
function Read-CapacitorAsset([string]$Name) {
    $entry = $zip.GetEntry("base/assets/$Name")
    if (!$entry -or $entry.Length -lt 1 -or $entry.Length -gt 2097152) { throw "Missing or invalid asset: $Name" }
    $reader = [System.IO.StreamReader]::new($entry.Open())
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
}
$zip = [System.IO.Compression.ZipFile]::OpenRead($Bundle)
try {
    $names = $zip.Entries.FullName
    if ($BeforeSigning -and ($names -match '^META-INF/(?:SIG-[^/]+|[^/]+\.(?:SF|RSA|DSA|EC))$')) { throw 'Expected an unsigned AAB' }
    if ($names -match '^(?!base/)[^/]+/manifest/AndroidManifest\.xml$') { throw 'Unreviewed additional bundle module' }
    if ($names -match '(^|/)today\.json$') { throw 'Preview fixture in release' }
    try {
        $config = Read-CapacitorAsset 'capacitor.config.json' | ConvertFrom-Json
        $plugins = Read-CapacitorAsset 'capacitor.plugins.json' | ConvertFrom-Json
    } catch { throw 'Invalid Capacitor configuration or plugin list' }
    if ($config.appId -cne $id -or $null -ne $config.server.url -or $config.server.cleartext -or $config.android.webContentsDebuggingEnabled) {
        throw 'Unexpected Capacitor identity, server override, cleartext or debugging'
    }
    $fcm = @($plugins | Where-Object { $_.pkg -ceq '@capacitor-firebase/messaging' -and $_.classpath -ceq "$messaging.FirebaseMessagingPlugin" })
    if ($fcm.Count -ne 1) { throw 'Missing Firebase Messaging plugin registration' }
    $html = Read-CapacitorAsset 'public/index.html'
    foreach ($ext in 'js','css') {
        $tag = if ($ext -eq 'js') { 'script' } else { 'link' }
        $attribute = if ($ext -eq 'js') { 'src' } else { 'href' }
        $found = 0
        foreach ($match in [regex]::Matches($html, "(?i)<$tag\b[^>]*>")) {
            if ($ext -eq 'css' -and $match.Value -notmatch '\srel\s*=\s*["'']stylesheet["'']') { continue }
            $pattern = '\s' + $attribute + '\s*=\s*["''](?:\./|/)?([a-zA-Z0-9_./-]+\.' + $ext + ')(?:[?#][^"'']*)?["'']'
            if ($match.Value -cmatch $pattern) {
                $path = $Matches[1]
                if ($path -match '(^/|(^|/)\.\.?/)' -or $zip.GetEntry("base/assets/public/$path").Length -le 0) {
                    throw "Missing local $ext resource"
                }
                $found++
            }
        }
        if (!$found) { throw "No bundled $ext referenced by index.html" }
    }
} finally { $zip.Dispose() }
if ($BeforeSigning) {
    Write-Output 'Validated unsigned Capacitor candidate (27).'
    return
}
& $java "$PSScriptRoot/VerifyUpload.java" $Bundle "$PSScriptRoot/certificate.sha256"
if ($LASTEXITCODE) { throw 'Unverified upload signature' }
Write-Output 'Validated Capacitor candidate (27) and existing upload certificate.'
