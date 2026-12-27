/** Native password storage: Keychain on macOS, Secret Service on Linux, and DPAPI on Windows. */
export { createPlatformVault, readPassword, removePassword, savePassword, storeName } from './platform-vault.js';
