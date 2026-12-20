/**
 * Phone-only behaviour for the iOS and Android app. Loaded with a dynamic
 * import from main.ts only when running inside the app, so the website never
 * downloads these plugins.
 */
import { App } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

/**
 * Sets up the app shell once the game is on screen:
 * - light status bar text on the black page;
 * - hides the splash screen (it covers the page while it first renders);
 * - Android's back button sends the app to the background instead of
 *   closing it mid-game (the game is a single page with no history to go back through).
 */
export async function setupNativeShell(): Promise<void> {
  await StatusBar.setStyle({ style: Style.Dark }).catch(() => { /* not supported on this device */ });
  await App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) history.back();
    else void App.minimizeApp();
  });
  await SplashScreen.hide();
}
