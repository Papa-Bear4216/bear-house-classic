// Android checks — recorded as blocked, not run.
// VM has no Android SDK. Galaxy Book has the SDK (emulator.exe present) but
// no AVD and no system image (checked Dec 5, 2026: emulator -list-avds empty,
// adb devices empty). A physical test phone is not on record.
// To unblock: create an AVD on the Galaxy Book (Android Studio > Device
// Manager) or connect a test phone, then run these checks there — do not
// invent emulator results here.
import { test } from '@playwright/test';

test.skip(true, 'Blocked: no AVD / system image on Galaxy Book, no Android SDK on this VM, no test phone. See docs/e2e/FEATURE_MATRIX.md.');
test('native sign-in deep link (com.bearhouse.app://auth-callback)', async () => {});
test('background and resume re-syncs the household', async () => {});
test('camera permission denial and retry on receipt scan', async () => {});
test('physical camera capture and push delivery', async () => {});
