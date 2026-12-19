# Inspect unminified verification builds without installing or signing them.
param([string]$Directory = "$PSScriptRoot/android/build/verification")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($variant in 'debug','release') {
    $preview = $variant -eq 'debug'
    foreach ($format in 'apk','aab') {
        $name = "$variant-check-unsigned.$format"
        $path = (Resolve-Path -LiteralPath (Join-Path $Directory $name)).Path
        $zip = [IO.Compression.ZipFile]::OpenRead($path)
        try {
            foreach ($resource in 'layout/today_widget.xml','xml/today_provider.xml','drawable/widget_background.xml') {
                $prefix = if ($format -eq 'aab') { 'base/res/' } else { 'res/' }
                $entry = $zip.GetEntry($prefix + $resource)
                if (($null -ne $entry) -eq $preview) { throw "Widget resource placement error in $name" }
            }
            $assets = @($zip.Entries | Where-Object Name -eq 'today.json')
            if ($preview) {
                $expected = if ($format -eq 'aab') { 'base/assets/today.json' } else { 'assets/today.json' }
                if ($assets.Count -ne 1 -or $assets[0].FullName -ne $expected) { throw "Missing fixture in $name" }
                $stream = $assets[0].Open()
                try {
                    $actual = Get-FileHash -InputStream $stream
                    if ($actual.Hash -ne (Get-FileHash "$PSScriptRoot/fixtures/today.json").Hash) {
                        throw "Unexpected fixture in $name"
                    }
                } finally { $stream.Dispose() }
            } elseif ($assets.Count) { throw "Fixture found in $name" }

            $found = @{}
            foreach ($dex in $zip.Entries | Where-Object FullName -Match '^(base/dex/)?classes[0-9]*\.dex$') {
                $stream = $dex.Open()
                $buffer = [IO.MemoryStream]::new()
                try {
                    $stream.CopyTo($buffer)
                    $text = [Text.Encoding]::ASCII.GetString($buffer.ToArray())
                    foreach ($match in [regex]::Matches($text, 'Lapp/rokafa/anytime/([A-Za-z0-9]+);')) {
                        $found[$match.Groups[1].Value] = $true
                    }
                    if ($text -match 'androidbrowserhelper|rokafa\.app') { throw "Web dependency in $name" }
                } finally { $stream.Dispose(); $buffer.Dispose() }
            }
            if ($found.ContainsKey('TodayActivity') -ne $preview) { throw "Unexpected preview entry in $name" }
            foreach ($class in 'MemberActivity','ClassEditorKt','SharingKt','AccountKt','ReverifyKt','AccessKt','ReminderReceiver','ReminderKt','LibraryKt','CoursesKt','AttachmentKt','TimeWidget','QuickKt') {
                if ($found.ContainsKey($class) -eq $preview) { throw "Unexpected $class placement in $name" }
            }
            if ($found.ContainsKey('TodayTest') -or $found.ContainsKey('MemberTest')) { throw "Tests in $name" }
            Write-Output "Verified $name"
        } finally { $zip.Dispose() }
    }
}
