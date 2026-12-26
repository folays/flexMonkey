# flexMonkey: privacy policy

Last updated: 2026-12-26

flexMonkey runs the scripts that you add, on the sites that you choose. It has no server, no account, no
analytics and no advertising. The extension sends no data to its author or to anybody else.

## What stays in your browser

flexMonkey keeps the following in the browser's extension storage, on your device:

- the scripts that you add to the extension, their settings and the sites they are for;
- the dark mode chosen for each site;
- the path of your scripts folder, if you use one;
- the values that your scripts store with `flexMonkey.setValue()`. They can contain content of a page, if
  your script puts it there;
- the scripts of a site as they were before the last AI session, so that you can go back to them.

This storage is not encrypted by flexMonkey.

## What is read, and why

- **The address of the page being opened**, to know whether you have scripts for that site. flexMonkey keeps
  no browsing history.
- **The files of your scripts folder**, only if you set one and allow access to file URLs in Chrome.
- **The content of pages**: your scripts can read and change the pages of the sites you chose. This is
  what they are for. On a site without a script, dark mode or AI session, flexMonkey injects nothing.

## Your scripts

A script does what its code says, with your session on the site. It can send data over the network
if it was written to do so. flexMonkey does not check this: read a script before you add it.

## AI session

You can open a session of one hour, for one site, that lets an AI assistant of your choice add scripts for that site.
flexMonkey creates a random key, copies it with a text for the assistant, and keeps it in memory until the session ends or the
browser closes. flexMonkey itself sends nothing to the assistant: you paste the text. What you give to an
assistant is covered by the privacy policy of that assistant.

## Sharing

No data is sold or transferred to third parties by flexMonkey. A script export or a backup is made only when you
ask for it, and goes only where you put it. A backup contains your scripts and their stored values.

## Deleting your data

Remove a script in the options page, or remove the extension: Chrome then deletes everything the extension
stored. The files of your scripts folder are never changed or deleted.

## Limited use

The use of information received by flexMonkey complies with the Chrome Web Store User Data Policy, including the
Limited Use requirements.

## Contact

https://github.com/folays/flexMonkey/issues
