import { useState } from 'react';

type Os = 'windows' | 'mac' | 'linux';

const OS_LABEL: Record<Os, string> = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };

function detectOs(): Os {
  const ua = navigator.userAgent;
  if (/Mac|iPhone|iPad/.test(ua)) return 'mac';
  if (/Linux|X11|CrOS/.test(ua) && !/Android/.test(ua)) return 'linux';
  return 'windows';
}

/** Phones and tablets: the page works there, the Java Edition of the game does not. */
export function isHandheld(): boolean {
  const ua = navigator.userAgent;
  // iPads call themselves Macs; a Mac with a touch screen is an iPad.
  return /Android|iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

const SAVES: Record<Os, string> = {
  windows: '%APPDATA%\\.minecraft\\saves',
  mac: '~/Library/Application Support/minecraft/saves',
  linux: '~/.minecraft/saves',
};

function CopyPath({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="path">
      <code>{text}</code>
      <button
        type="button"
        className="copy"
        onClick={() => {
          navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

export function InstallGuide({ folderName, fileName, minVersion }: { folderName: string; fileName: string; minVersion: string }) {
  const [os, setOs] = useState<Os>(detectOs);
  const folder = <strong className="folder">{folderName}</strong>;

  return (
    <section className="install" aria-labelledby="install-title">
      <h2 id="install-title">Install it in Minecraft</h2>
      <div className="os-tabs" role="tablist" aria-label="Your computer">
        {(Object.keys(OS_LABEL) as Os[]).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={os === key} className={os === key ? 'is-on' : undefined} onClick={() => setOs(key)}>
            {OS_LABEL[key]}
          </button>
        ))}
      </div>

      <ol className="install-steps">
        <li>
          <h3>Unpack the download</h3>
          {os === 'windows' && (
            <p>
              Open your Downloads folder, right-click <code>{fileName}</code> and choose “Extract All”. You get a folder named {folder}.
            </p>
          )}
          {os === 'mac' && (
            <p>
              Double-click <code>{fileName}</code> in Downloads. You get a folder named {folder}. Safari may have unpacked it for you already.
            </p>
          )}
          {os === 'linux' && (
            <p>
              Extract <code>{fileName}</code> with your file manager or <code>unzip</code>. You get a folder named {folder}.
            </p>
          )}
        </li>
        <li>
          <h3>Open your saves folder</h3>
          {os === 'windows' && (
            <p>
              Press <kbd>Win</kbd> + <kbd>R</kbd>, paste this and press Enter:
            </p>
          )}
          {os === 'mac' && (
            <p>
              In Finder press <kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>G</kbd>, paste this and press Return:
            </p>
          )}
          {os === 'linux' && <p>Open this folder in your file manager:</p>}
          <CopyPath text={SAVES[os]} />
          <p className="aside">
            Not there? In Minecraft go to Singleplayer, select any world, then Edit and “Open World Folder”. The saves folder is one level up from the folder that opens.
          </p>
        </li>
        <li>
          <h3>Move the world in</h3>
          <p>
            Drag the {folder} folder into <code>saves</code>. Opening {folder} should show <code>level.dat</code> directly, not another folder of the same name.
          </p>
        </li>
        <li>
          <h3>Play</h3>
          <p>
            Start Minecraft: Java Edition {minVersion} or newer, choose Singleplayer and open {folder}. Newer versions update the world the first time you open it, which takes a
            moment.
          </p>
        </li>
      </ol>

      <p className="aside">
        Cheats are on, so <code>/gamemode creative</code> or <code>/tp</code> work at any time. Beyond the edge of your area the world is empty. Bedrock Edition (consoles, phones,
        Minecraft for Windows) cannot open Java worlds.
      </p>
    </section>
  );
}

/** How a .mcworld file gets into Minecraft: Bedrock Edition. Opening it is all there is to it, where files can be opened. */
export function BedrockGuide({ fileName, worldName }: { fileName: string; worldName: string }) {
  return (
    <section className="install" aria-labelledby="install-title">
      <h2 id="install-title">Install it in Minecraft</h2>
      <ol className="install-steps">
        <li>
          <h3>Open the download</h3>
          <p>
            <strong>Windows:</strong> double-click <code>{fileName}</code> in Downloads.
          </p>
          <p>
            <strong>Android:</strong> tap the finished download and choose Minecraft.
          </p>
          <p>
            <strong>iPhone and iPad:</strong> find <code>{fileName}</code> in the Files app, tap it, and choose Minecraft from the share sheet if it does not open by itself.
          </p>
        </li>
        <li>
          <h3>Wait for the import</h3>
          <p>Minecraft starts and says “World import started”, then “World import finished successfully”.</p>
        </li>
        <li>
          <h3>Play</h3>
          <p>
            Choose Play. <strong className="folder">{worldName}</strong> is in your list of worlds.
          </p>
        </li>
      </ol>
      <p className="aside">
        Xbox, PlayStation and Switch cannot open world files. A world imported on a phone or a computer can be put on a Realm and played from a console there. Beyond the edge of
        your area the world is empty.
      </p>
    </section>
  );
}
