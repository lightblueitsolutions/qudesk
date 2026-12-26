# Counter PC print set-up

**For:** anyone at the front desk. You don't need to know QuDesk. **When:** once on every counter PC that prints, and again after a new printer or a new PC. **Time:** 15 minutes. **You need:** a Windows PC with Chrome, an 80 mm receipt printer with paper in it, and a QuDesk sign-in.

## Do this

1. **Connect the printer.** Plug it in and switch it on. Install its driver from the maker's website (search for the model name and the word "driver").
2. **Make it the default printer.** Windows **Settings**, **Bluetooth & devices**, **Printers & scanners**. Turn **off** "Let Windows manage my default printer". Click the receipt printer, then **Set as default**.
3. **Set the paper.** On the same page open **Printing preferences**. Paper size: the 80 mm roll (often "80 mm x 297 mm" or "Roll paper 80 mm"). If you see **Cut**, choose "at end of page". Press **OK**.
4. **Make the QuDesk shortcut.** Right-click the Chrome icon on the desktop, **Properties**. Click at the very end of the box **Target**, type a space, then:

   `--kiosk-printing https://www.qudesk.in`

   The box now ends with `chrome.exe" --kiosk-printing https://www.qudesk.in`. Press **OK** and rename the icon to **QuDesk**.
5. **Start it with the PC.** Press the Windows key and R together, type `shell:startup`, press Enter. Copy the **QuDesk** icon into the folder that opens.
6. **Restart the PC** and sign in to QuDesk in the window that opens by itself. From now on, always use this icon.
7. **Print one.** Check in a test visitor at the front desk. The paper comes out without any question on the screen.

## It is right when

- The paper is narrow, all words are complete on both sides, and it is cut just below the last line.
- No print window opened.
- You sent **one photo of the print** to your manager. Then close the test visit with **Check out**.

## If it is not right

| What you see | What to do |
| --- | --- |
| A print window opens | Close **every** Chrome window and start with the QuDesk icon. If it still opens: Chrome, Settings, System, turn off "Continue running background apps", close Chrome again |
| It prints on A4 or on another printer | Do step 2 again. Then start normal Chrome, print anything once on the receipt printer, close Chrome and start with the QuDesk icon |
| Words are cut at the side | Do step 3 again: the paper size is wrong |
| A long empty strip after the print | Printing preferences: turn off extra feed, choose cut at end of page |
| Nothing comes out, or the paper stays white | In QuDesk, Settings, Counters, this counter: "Auto print token" must be on. Only one side of the paper can print: turn the roll over. Close the lid. Then switch the printer off and on |
| The QuDesk page can't be opened | Check the internet first. A desk that was open before can go on without it |
