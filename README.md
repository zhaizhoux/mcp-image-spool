# MCP Image Spool

Keep large screenshots on disk while your local AI agent receives a small file receipt. Wrap an existing MCP stdio server to save its PNG, JPEG, GIF or WebP tool results without changing the server.

## Try a screenshot

With Node.js 22.12 or newer, run the demo from the GitHub release:

```sh
npx --yes --package=https://github.com/zhaizhoux/mcp-image-spool/releases/download/v0.1.0/mcp-image-spool-0.1.0.tgz mcp-image-spool demo
```

The demo starts a local server, requests a calibration image over MCP, then reads the saved file and compares it byte for byte with the original. One Windows run printed:

```text
Inline image block: 122141 JSON bytes
File receipt block: 364 JSON bytes
Verified PNG: 91568 bytes
```

The final line prints the file path. The receipt size varies with the destination path. These figures measure serialized MCP content blocks. To choose where the demo writes the file, append `--dir ./screens`.

## Connect an existing server

Install the CLI in a persistent location:

```sh
npm install --global https://github.com/zhaizhoux/mcp-image-spool/releases/download/v0.1.0/mcp-image-spool-0.1.0.tgz
```

Run `mcp-image-spool entrypoint` and paste the printed path into the first argument below. Put your current server executable and arguments after `--`. Keep any environment settings your server already uses. Choose a writable directory that the agent's file or image viewer can read.

```json
{
  "mcpServers": {
    "screenshots": {
      "command": "node",
      "args": [
        "/opt/mcp-image-spool/bin/cli.mjs",
        "wrap",
        "--dir", "/work/screens",
        "--",
        "node", "/opt/capture-server/index.mjs"
      ]
    }
  }
}
```

The wrapper launches the executable directly. On Windows you can supply `node.exe` and an absolute path to the server's JavaScript entry point. Restart the client and call your screenshot tool. For visual inspection, open the receipt's `path` using the agent's image viewer.

| Option | Behavior |
| --- | --- |
| `--dir PATH` | Required. Destination for saved images. Use a private directory on a filesystem that supports hard links. |
| `--min-bytes N` | Save images at or above this decoded size. The default is 65536. Smaller images stay inline. |
| `--tool NAME` | Restrict conversion to this exact tool name. Repeat to select several tools. Omit to include all tools. |

## What the client receives

A matching image in `tools/call` result `content` becomes a text block. Its `text` contains a JSON object with the absolute `path`, original `mimeType`, decoded `bytes` and hexadecimal `sha256`. Identical images reuse the same file. Companion text, block order, annotations and structured output are preserved. If storage fails, the wrapper forwards the inline image and reports the failure on stderr.

This runs between a **local stdio client and server**. It leaves nested image data and remote HTTP transports outside its scope. Each stdio message can be up to 64 MiB. Files remain in the chosen directory until you delete them. Use the tool filter when another tool needs to present pixels directly to the model.

## Development

```sh
npm ci
npm run lint
npm test
npm run demo
```

The runtime uses Node's standard library. Tests exercise a real stdio handshake, out-of-order replies, exact file recovery and write failures.
