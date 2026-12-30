# quarry-connect

Lets a Quarry page in your browser open databases on this computer.

The page shows the whole command, with your own code in it. It can start with an address on the page's own server instead of the name `quarry-connect`; both run the same program. Choose **New connection**, then **On this computer**, and run the command it gives you:

```bash
npx quarry-connect <code> --site https://quarry.example.com
```

Keep the window open while you use the page. Press Ctrl+C to stop.

| Option | What it does |
|---|---|
| `--site` | The address of the page. No other page can use the helper |
| `--allow-writes` | Lets the page change data, after you confirm each statement. Without it, the helper only reads |
| `--network` | Also opens databases on other computers on your network. Without it, only this computer |

## What it can and can't do

- It listens on `127.0.0.1`, so other computers can't connect to it.
- It answers only the page you named, and only with your code.
- Your browser talks to it directly. Rows and passwords don't pass through Quarry's server.
- Passwords are kept in memory and forgotten when it stops.

It works with PostgreSQL, MySQL, MariaDB and MongoDB, and needs Node.js 20.19 or later.
