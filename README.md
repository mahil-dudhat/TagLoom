# TagLoom

TagLoom is a vendor-independent HMI graphics builder based on standard OPC UA communication. Draw operator screens in a browser, connect them to any controller or server that speaks OPC UA, and run them. One project can read from and write to several controllers at once.

![Run mode with a pump faceplate open](docs/run.png)

> **Not yet proven in a plant.** It has been tried against its own simulated plant, not against vendor hardware. Test it thoroughly before relying on it. It is not a safety system.

## What it does

- **Design and Run modes.** Design keeps the drawing still while you work. Run shows it as operators will see it, with live values and working controls.
- **Drawing.** 96 symbols for tanks, pumps, valves, instruments, terminals and seven more process libraries, pipes that stay joined, grouping, aligning, undo, pop-up windows and screens built on top of other screens.
- **Your own components.** Import an SVG, make its parts fill, change color, spin or move, and place it once for each unit.
- **Tags.** Placeholders to map later, matching by name, scaling, formulas, single bits and list items.
- **Faceplates.** Draw one window for a kind of equipment and open it from every pump, valve, controller or tank of that kind.
- **Room to work.** Side panels, alarms and windows fold away, and the full area hides the rest.
- **Commands.** Faceplates, equipment panels, buttons and setpoints, checked against the person's level and the allowed range, confirmed and logged.
- **Alarms.** Banner, priorities, acknowledging, shelving, suppression, out of service, history and sound. It can also show alarms a control system raises itself.
- **Trends.** On screens, in equipment panels and on their own page, with history on disk.
- **Deploying.** Versions with your own number, name and description. The last five are kept and you can go back to any of them, and a runtime package for a plant computer without the internet.
- **Simulation.** On or off for each source at any time.

## Start

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

Open http://localhost:8080 and create the first manager account. The project that opens is an example, a products terminal running on the built-in simulation. To use your own controllers, open **Sources** and choose **Add a source** for each one.

### If it does not start

"Cannot find module" or "packages are missing" means the install did not finish. Delete the `node_modules` folder, run `npm ci` in the folder that holds `package.json`, and start again. If the same file goes missing again, check whether antivirus software removed it.

## From drawing to operators

1. **Sources.** Add your OPC UA servers. *Check server* shows how each one can be reached. An encrypted server must also trust the gateway's certificate, which you can download there.
2. **Screens.** Add symbols and type tag names under **Live data**. A name that does not exist yet becomes a placeholder.
3. **Tags.** Choose a point for each placeholder, or use **Match by name**. Set units, ranges and who may send commands.
4. **Alarms.** Set limits, priorities and what the operator should do.
5. **Run.** Switch to Run and try it. Commands from here reach real controllers unless the source is simulated.
6. **Deploy.** Give the version a number, a name and a note on what changed. Operators see it at once at `/run`. **Go back to this** beside an older version brings it back, and can load it into the builder too. Your later edits stay in the draft until you deploy again.

![Design mode](docs/design.png)

## Security levels

Each level includes the ones before it.

| Level | Can do |
| --- | --- |
| Operator | See the deployed screens, acknowledge alarms, send operator commands |
| Supervisor | Change supervisor setpoints, shelve alarms, see the log |
| Engineer | Build and deploy, turn simulation on or off, take alarms out of service |
| Manager | Add people and set their levels |

## Faceplates

A faceplate is a small window for one piece of equipment. In Design, choose **Add faceplate** and start from the pump, motor operated valve, controller or tank, or from an empty one. Use `{unit}` in its tags and text:

| On the faceplate | Opened from pump P-101 |
| --- | --- |
| `{unit}.Run` | `P-101.Run` |
| `{unit}.DischP` | `P-101.DischP` |

Tick the kinds of symbol it opens for, and every symbol of that kind uses it when most of its tags exist. To choose one yourself, select a symbol and set **When an operator clicks it** to **Open a faceplate I choose**. A button can open one too. The unit name comes from the symbol's first tag unless you type another.

In Run, faceplates can be moved, resized, folded to their title and kept open while you change screens. Esc closes the one on top.

## More room

The strip beside each side panel folds it. In Run, **Fold** shrinks the alarms to one line beside the screen names, where the worst alarm always stays in sight. **Full area** (F while drawing) hides the header as well.

## Example projects

Open them under **Deploy**. Opening one replaces your draft, so export your own project first.

- **Products terminal.** Gasoline, diesel and ethanol arrive by pipeline, rail car and truck, are stored in seven tanks and leave by truck, ship and pipeline. It has 12 P&ID style screens, 6 faceplates, 137 alarms and about 1,000 tags. The terminal starts its own movements until you take over. Its *Utilities and safety* screen sets the speed and can trip a pump, block a strainer or raise a gas alarm. Sizes, limits and tag names are made up, so do not use them for a real design.
- **Transfer area.** Two tanks and a pump on two screens.

## Custom components

Under **Components**, import an SVG and click a part to give it a behavior. Name its tag with a placeholder, such as `{unit}.Level`. When you place the component, type a unit name: `R201` links it to `R201.Level` and creates the tags that are missing. Scripts, links and embedded pictures in an SVG are left out.

## Formulas

A calculated tag names other tags in braces:

```
({TK101.Level} + {TK102.Level}) / 2
if({P101.Run} and {FT101.Flow} < 5, 1, 0)
```

## Simulation

Both kinds are on the **Sources** page. A mark at the top of every page shows when something is simulated.

- **Simulated plant:** both example sites behind a real OPC UA server. Turn it off when you do not need it.
- **Simulate a source:** the gateway disconnects from that controller and makes up values for its tags, inside each tag's range. Commands never reach the controller.

## Export

| Export | Contents |
| --- | --- |
| Project | Screens, tags, alarms, components and source addresses. Open it in another builder |
| Runtime package | The deployed screens and the gateway, ready to run. The other computer needs only Node.js |
| Tag and alarm lists | CSV for a spreadsheet, and back again |
| Screen pictures | SVG, or PDF through the print window |
| Components | Your own symbols, for other projects |

Passwords, people and certificates are never exported.

## Drawing shortcuts

| Keys | Action |
| --- | --- |
| V, P, L, T | Select, pipe, line, text |
| Shift + click | Select more |
| Ctrl + Z, Ctrl + Y | Undo, redo |
| Ctrl + C, X, V, D | Copy, cut, paste, duplicate |
| Ctrl + G, Ctrl + Shift + G | Group, ungroup |
| Arrows, Shift + arrows | Move by 1, move by 10 |
| Ctrl + wheel | Zoom |
| F | Full area |
| Alt while dragging | Ignore the grid |

## Settings

Set these as environment variables.

| Name | Meaning | Default |
| --- | --- | --- |
| `PORT` | Port for the web page | `8080` |
| `HOST` | Address to listen on. `0.0.0.0` opens it to the network | `127.0.0.1` |
| `HMI_TLS_CERT`, `HMI_TLS_KEY` | Certificate and key files for HTTPS | none |
| `HMI_DATA` | Where projects, people, history and certificates are kept | `.tagloom` in your home folder |
| `HMI_HISTORY_DAYS` | Days of trend history to keep | `30` |
| `HMI_SIM_PORT` | Port the simulated plant uses on this computer | `48400` |

## Updating

Unzip the new version into a new folder, then run `npm install` and `npm start`. Projects and accounts are kept in your home folder, so they carry over. If you used it before it was called TagLoom, close the old version first and the `.hmi-graphics-builder` folder is renamed to `.tagloom` for you.

## Security

- Only the computer running the gateway can open it until you set `HOST`. Set the HTTPS files as well, or passwords and commands cross the network unencrypted.
- The first manager can only be created on that computer.
- The data folder holds the passwords for your OPC UA servers as plain text, because the gateway needs them to sign in, along with its private key. Limit who can read it and never commit it.
- The simulated plant only accepts connections from the same computer. Its sign-in, `engineer` and `simulator`, is not a secret.
- Interlocks and trips belong in the controller.

## Standards

The defaults follow the ideas in ISA-101 (grey screens, color kept for abnormal conditions, display levels), ISA-18.2 (alarm states, priorities, shelving) and ISA-5.1 (instrument symbols and tag names). The project has not been assessed for conformance with any standard.

## Not included

OPC Classic (DA), OPC UA structures as single tags, writing to lists or to single bits, user accounts from a company directory, and redundant gateways.

## How it fits together

```
browser  <-- HTTP and WebSocket -->  gateway  <-- OPC UA -->  controllers and servers
```

| Folder | Contents |
| --- | --- |
| `server` | The gateway: web server, OPC UA connections, alarms, history, people, projects |
| `public` | The browser app. Plain JavaScript, no build step |
| `simulator` | The simulated plant |
| `docs` | Pictures for this page |

To add a symbol, add an entry to `SYMBOLS` in `public/js/symbols.js`.

## License

[MIT](LICENSE). The [Barlow](https://github.com/jpt/barlow) font by Jeremy Tribby is under the SIL Open Font License, in `public/fonts`.
