"""Offline: python3 ios/check.py [--generated after cap sync ios and xcodegen generate]."""
import json
import plistlib
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

base = Path(__file__).resolve().parent / 'App'


def source(path):
    return (base / path).read_text(encoding='utf-8')


def plist(path):
    return plistlib.loads((base / path).read_bytes())


app = 'app.rokafa.anytime'
group = 'group.' + app
spec = source('project.yml')
targets = spec.split('targets:\n', 1)[1]
main, extension = targets.split('\n  TodayWidget:\n')
assert 'IPHONEOS_DEPLOYMENT_TARGET: "16.0"' in spec
assert 'OTHER_LDFLAGS: "$(inherited) -ObjC"' in main
assert '- target: TodayWidget\n        embed: true' in main
assert 'APPLICATION_EXTENSION_API_ONLY: YES' in extension and 'SKIP_INSTALL: YES' in extension
assert 'CapApp-SPM' not in extension
for target, folder, bundle, profile in [
    (main, 'App', app, 'ANYTIME_APP_PROFILE'),
    (extension, 'Widget', app + '.schedule', 'ANYTIME_WIDGET_PROFILE'),
]:
    assert 'PRODUCT_BUNDLE_IDENTIFIER: ' + bundle in [line.strip() for line in target.splitlines()]
    assert f'PROVISIONING_PROFILE_SPECIFIER: "$({profile})"' in target
    assert f'INFOPLIST_FILE: {folder}/Info.plist' in target
    assert f'CODE_SIGN_ENTITLEMENTS: {folder}/{folder}.entitlements' in target
    info = plist(f'{folder}/Info.plist')
    assert info['CFBundleIdentifier'] == '$(PRODUCT_BUNDLE_IDENTIFIER)'
    assert info['CFBundleShortVersionString'] == '$(MARKETING_VERSION)'
    assert info['CFBundleVersion'] == '$(CURRENT_PROJECT_VERSION)'
    rights = plist(f'{folder}/{folder}.entitlements')
    assert rights['com.apple.security.application-groups'] == [group]
    assert f'path: {folder}/PrivacyInfo.xcprivacy' in target
    types = plist(f'{folder}/PrivacyInfo.xcprivacy')['NSPrivacyAccessedAPITypes']
    assert any('1C8F.1' in t['NSPrivacyAccessedAPITypeReasons'] for t in types)
    if folder == 'App':
        assert rights['aps-environment'] == 'production'
        assert info['FirebaseMessagingAutoInitEnabled'] is False
        key = 'UISupportedInterfaceOrientations'
        portrait = ['UIInterfaceOrientationPortrait']
        assert info[key] == portrait and info.get(key + '~iphone', portrait) == portrait
        assert sorted(info[key + '~ipad']) == sorted([
            'UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown',
            'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight',
        ])
        assert 'UIApplicationSceneManifest' in info and 'WindowGroup' in source('App/App.swift')
        ElementTree.parse(base / 'App/Base.lproj' / (info['UILaunchStoryboardName'] + '.storyboard'))
    else:
        assert 'aps-environment' not in rights
        assert info['NSExtension']['NSExtensionPointIdentifier'] == 'com.apple.widgetkit-extension'

bridge, widget = source('App/WidgetBridge.swift'), source('Widget/TodayWidget.swift')
shared = source('Shared/Schedule.swift')
assert main.count('- path: Shared') == 1 and extension.count('- path: Shared') == 1
assert plist('App/Info.plist')['NSSupportsLiveActivities'] is True
assert group in shared and group in bridge
assert 'registerPluginInstance(WidgetBridgePlugin())' in bridge and 'jsName = "WidgetBridge"' in bridge
assert 'BridgeController()' in source('App/CapacitorView.swift')
kind = re.search(r'StaticConfiguration\(kind: "([^"]+)"', widget).group(1)
assert f'reloadTimelines(ofKind: "{kind}")' in bridge
assert 'FirebaseMessagingPlugin.handleRemoteNotificationReceived' in source('App/AppDelegate.swift')
print('App and widget IDs, entitlements, plist, scene and bridge source checks passed.')

if '--generated' in sys.argv:
    # Inspect registration metadata only. Never open Firebase settings or profiles.
    config = json.loads(source('App/capacitor.config.json'))
    assert config['appId'] == app and (base / 'App/public/index.html').is_file()
    packages = source('CapApp-SPM/Package.swift')
    project = source('App.xcodeproj/project.pbxproj')
    plugins = ['App', 'Filesystem', 'Haptics', 'LocalNotifications', 'Preferences', 'Share']
    messaging = (base / 'App/GoogleService-Info.plist').is_file()
    if messaging:
        plugins.append('FirebaseMessaging')
    assert ('FirebaseMessagingPlugin' in config['packageClassList']) == messaging
    assert ('CapacitorFirebaseMessaging' in packages) == messaging
    assert ('GoogleService-Info.plist in Resources' in project) == messaging
    for name in plugins:
        assert name + 'Plugin' in config['packageClassList'], name
        assert f'.product(name: "Capacitor{name}"' in packages, name
    for item in ['WidgetBridge.swift in Sources', 'TodayWidget.swift in Sources',
                 'TodayWidget.appex in Embed', 'capacitor.config.json in Resources',
                 'public in Resources', 'CapApp-SPM in Frameworks', app + '.schedule']:
        assert item in project, item
    print('Generated package, plugin registration, bundled web resources and widget embedding passed.')
