# blepblep hackathon video script

Estimated read time at a relaxed pace is about 1 min 45 sec (45 s for the 3 slides, 60 s for the live demo).

## Slide 1: Problem (~22 s)

Finding top profitable wallets really shouldn't feel like doing taxes.

There are plenty of tools out there that track wallet profit and loss, but they all have the same few problems. First, they're hard to explore. Second, there's zero fun or interaction. Every trader has their own style and personality, and none of that shows up on a spreadsheet. It's just dead boring.

And lastly, there's nothing worth sharing. Sometimes people want to share their trading journey or flex a win, and existing platforms don't give them a fun way to do it.

## Slide 2: Solution (~16 s)

So that's why I built **blepblep**.

Blepblep is a fun, interactive way to discover top profitable Solana wallets. Instead of rows in a table, every wallet becomes a mascot, grouped into a 5-story tower by profitability. The higher up a mascot lives, the more profitable the wallet is. I'll show you how it feels in the live demo in a second.

## Slide 3: CoinGecko API (~10 s)

All of the live Solana data comes straight from the CoinGecko Onchain API, specifically the trending pools, top traders, tokens, and wallets endpoints.

Alright, without further delay, let's jump straight into the live demo.

## Live demo walkthrough (~60 s)

### 1. Tower View (~10 s)

*Cue: Start on `https://blepblep.weii-hann-work.workers.dev/` showing all 5 floors animating.*

Here we are in the 5-story Tower View. Every floor is live, starting from F1 Basement at the bottom all the way up to F5 Penthouse for traders over $100K in realized profit.

### 2. Ride the elevator (~12 s)

*Cue: Click the **F5 Penthouse** sample pill, or paste a wallet address and click **Go**. Once inside, tap `A`/`D` and `Space` to walk and hop.*

You don't even need to connect a wallet. Just paste any Solana address, or try one of the sample wallets up top, and you ride the elevator straight to your floor. Now your mascot spawns right in the room and you can walk around and explore.

### 3. Inspect a whale and Compare vs Me (~16 s)

*Cue: Open **ROSTER**, click a neighboring whale to open the drawer, pause briefly on holdings and swaps, then click **Compare vs Me**.*

You can open the floor roster to browse up to 100 live traders on each floor, or click any mascot directly to check their real holdings and recent swaps from CoinGecko.

Even better, hit **Compare vs Me** to see how your wallet stacks up head to head, including your PnL gap, win rate, and the exact tokens you both traded.

### 4. Long-Tail Token Spotlight (~12 s)

*Cue: Close the drawer and click a green trending token pill or an F5 trophy pedestal.*

If you're curious who actually won big on a trending long-tail coin, just click any trending token up here or paste a token mint. The whole tower switches into Spotlight mode and shows you the real top traders for that specific coin.

### 5. Share Card and wrap-up (~10 s)

*Cue: Click **Share Card** to open the Rank Card modal and hover over **Download PNG**.*

And finally, whenever you want to share your rank on X, click **Share Card** to download a clean, onchain-verified floor pass with your mascot, realized PnL, and biggest winning token.

That's **blepblep**. Go paste your wallet and see what floor you land on. Thanks for watching.
