# Setting up a counter PC to print tokens

QuDesk prints tokens and pickup slips as 80 mm receipts. Each print is already sized at 80 mm wide and just as long as the slip, so any 80 mm thermal printer works. Do these steps once on every counter PC that prints. A front-desk employee can follow them.

## 1. Make the thermal printer the default printer (Windows)

1. Plug in the printer and install its driver from the maker's website (search the model name and "driver").
2. Open **Settings → Bluetooth & devices → Printers & scanners**.
3. Turn **off** "Let Windows manage my default printer".
4. Click the thermal printer and press **Set as default**.

## 2. Set the paper to 80 mm in the printer settings

1. On the same printer page, open **Printing preferences**.
2. Set **Paper size** to the 80 mm roll (it is usually named "80 mm x 297 mm", "Roll paper 80 mm" or "80 x 3276 mm").
3. If there is a **Paper cut** or **Cut** option, choose **Cut at end of page** (or "document").
4. Press **OK**.

## 3. Print once from Chrome to check

1. In QuDesk, issue a test token.
2. In Chrome's print window, check that **Destination** is the thermal printer and **Margins** is **None**. The preview should show a narrow receipt, not an A4 page.
3. Press **Print**. Chrome remembers this printer for next time.

## 4. Print without the print window (kiosk printing)

This makes every token print straight away, with no window to click.

1. Right-click the Chrome shortcut on the desktop and choose **Properties**.
2. In **Target**, after the closing quote of `chrome.exe"`, add a space and then:

   `--kiosk-printing https://www.qudesk.in`

   It should look like this:

   `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing https://www.qudesk.in`
3. Press **OK**.
4. Close **every** Chrome window (also check the system tray near the clock), then open Chrome from this shortcut. The setting only works when Chrome starts from it.

Kiosk printing sends to the printer Chrome used last, so do step 3 first.

## If a print still comes out wrong

- **Comes out on A4 or Letter:** the print went to a normal office printer. Pick the thermal printer as in step 1 and step 3.
- **Text is cut at the sides:** set the paper size again in step 2 and set Margins to None.
- **Long blank paper after the slip:** in Printing preferences, turn off any "Feed" or "Paper saving: off" option and choose cut at end of page.
- **Nothing prints in kiosk mode:** close every Chrome window and start Chrome from the shortcut again.
