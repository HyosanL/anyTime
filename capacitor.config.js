import { existsSync } from 'node:fs';

// FCM 설정 파일이 없는 플랫폼에서 메시징 플러그인을 넣으면 시작하자마자 죽는다 → 있을 때만 포함.
const plugins = ['@capacitor/app', '@capacitor/local-notifications', '@capacitor/haptics',
  '@capacitor/filesystem', '@capacitor/share', '@capacitor/preferences'];
const fcm = (file) => (existsSync(file) ? [...plugins, '@capacitor-firebase/messaging'] : plugins);

export default {
  appId: 'app.rokafa.anytime',
  appName: '애타',
  webDir: 'dist',
  android: { includePlugins: fcm('android/app/google-services.json') },
  ios: { includePlugins: fcm('ios/App/App/GoogleService-Info.plist'), contentInset: 'never' },
  plugins: {
    SystemBars: { insetsHandling: 'css' },
    FirebaseMessaging: { presentationOptions: ['alert', 'sound'] },
  },
};
