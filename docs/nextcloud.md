# Nextcloud and WebDAV

plated can keep the recipe library in a folder on a Nextcloud or any other WebDAV server, so several people can work on the same recipes. This is optional. Without it, plated works on a local folder as before.

## How it works

plated keeps a copy of the server folder on your computer and works on that copy. Saving is as fast as with a local folder, and plated also works offline. In the background it sends your changes to the server and fetches the ones from other people: right after you save, every 30 seconds while the window is in front, and every two minutes otherwise. Changes made offline go out once the server is reachable again. When you quit, plated tries for a few seconds to send what is still waiting.

The status line under the recipe list shows where things stand: synced, offline with the number of waiting changes, a conflict, or that a new login is needed. Click it to sync right away or to deal with what it reports.

Categories, units and the card style live in `plated-library.json` in the same folder, so everyone using the folder prints the same cards. When two people change them at the same time, plated merges both changes. If both changed the same value, the version on the server wins.

## Connecting to Nextcloud

1. In Nextcloud, decide on a folder, for example `plated` or `Shared/Rezepte`. plated creates it if it does not exist.
2. In plated, open **Settings → Share**, pick **Nextcloud**, enter the server address (`cloud.example.com` or `https://example.com/nextcloud`) and the folder.
3. Click **Log in in the browser**. Nextcloud's login page opens in your browser. Log in there and grant access. plated connects as soon as you are done.

plated never sees your password. Nextcloud creates an app password just for plated, which you find under **Settings → Security → Devices & sessions** in Nextcloud. You can revoke it there at any time. **Disconnect** in plated revokes it as well.

To work together, share the folder in Nextcloud with the other people, with edit rights. Each of them connects plated to the shared folder from their own account. A shared folder shows up under the name it has in their files, often in `Shared/`.

### Single sign-on with authentik or another OpenID Connect provider

If your Nextcloud logs people in through OpenID Connect (the `user_oidc` app with authentik, Keycloak, Authelia and the like), nothing special is needed in plated. The login runs in your normal browser, so Nextcloud forwards you to authentik as usual, including two-factor and passkeys, and an existing authentik session is reused. Logins that only allow the identity provider (`allow_multiple_user_backends` set to 0) work too.

plated looks up your Nextcloud user id after the login. With `user_oidc` that id is often a hash and differs from the name you log in with. plated uses it for the folder address, so you do not have to know it.

One thing for administrators: the app password belongs to Nextcloud, not to authentik. Disabling a person in authentik does not end plated's access. Disable the Nextcloud account as well (in **Users** or with `occ user:disable`), which stops all its app passwords, or have the person revoke plated under Devices & sessions.

## Connecting to another WebDAV server

Pick **WebDAV** in **Settings → Share** and enter the full address of the folder, your user name and password. Use an app password if your server offers one. The folder must already exist.

## Conflicts

plated only replaces a file on the server if nobody changed it since plated last fetched it. If someone did, nothing is overwritten. plated marks a conflict, and if the recipe is open, it asks right away:

| Situation | Choices |
| --- | --- |
| Both of you changed the recipe | Load the other version, keep mine and overwrite, or keep both (yours becomes a copy named "… (conflict)") |
| Someone deleted it while you edited it | Delete it here too, or restore yours |
| You deleted it while someone changed it | Restore the other version, or delete anyway |
| The server refused your change (read-only share) | Discard your change, or keep it as a new recipe |

**Later** leaves the conflict for now. You can keep editing in the meantime; plated just does not sync that recipe until you decide. Open conflicts are listed in the settings and in the status line.

Two new recipes with the same title from two people are not a conflict. The later one gets a number, `Salat 2.plated.json`.

## Security

- plated only talks to servers over https. Plain http is accepted only for the computer itself (`localhost`), for testing.
- The certificate is checked like in Chromium, with the system's certificates and proxy settings. plated has no switch to accept invalid certificates. If your server uses its own certificate authority, add it to the system certificate store.
- plated does not follow redirects with your login. If the server sends one, plated tells you the address to enter instead.
- The password is stored encrypted in the system keyring (GNOME Keyring, KWallet, macOS Keychain). On Linux desktops that Chromium does not recognise, such as Hyprland or Sway, plated asks for the Secret Service (`gnome-keyring`, KeePassXC and others provide it). You can choose the store yourself with `plated --password-store=gnome-libsecret` or `--password-store=kwallet6`. Without any keyring plated does not store the password at all. You log in again at every start, and for Nextcloud plated revokes the app password when it quits.
- The copy of the folder is in plated's settings folder (`~/.config/plated/remote/` on Linux), readable only by you. **Disconnect** deletes it together with the stored password.
- Files from the server are treated as untrusted. plated only accepts plain file names inside the folder, ignores files over 1 MB, and checks and limits every value before using it.
