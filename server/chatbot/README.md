# Haggle Assistant

The chat widget sends recent messages and page context to `POST /api/chat`. The route supports JSON responses with `stream: false` and the widget’s default server-sent events. `GET /api/chat/status` reports the engine and optional Ollama status separately.

## Teaching the assistant

- Add labelled examples to `shopping-language.js` for new ways of asking a product question. Each asterisk captures a product name. Put the specific words outside the slot. The longest matching example wins. Keep store, budget and follow-up handling in `nlu.js`.
- Add general guidance and varied example questions to `shopping-guides.js`. Its nearest-neighbour classifier fits term weights from these examples at process startup. It needs no external model and does not train on customer messages. Include a test with a held-out paraphrase and a product query that should stay in retrieval.
- Use `knowledge.js` for facts about Haggle. Extension answers read the version from the packaged manifest.
- Catalogue additions are searchable through the existing catalogue pipeline. Prices, model names and current offers belong in the data sources. Avoid putting them in training examples or answers.
- Run `node --test tests/shopping-assistant.test.js tests/chatbot-knowledge.test.js tests/assistant-suite.test.js` and `npm test` before release.

## Buying advice

The assistant filters history by listing name, matching retailer, known product ID and INR. It uses the last observation on each Indian calendar day. A timing verdict requires three observed days spanning at least a week, a recent history point within seven days and a price checked within 24 hours. This is a heuristic, not a prediction.

A price below the daily average and within 3% of the low or lower is a buying signal. A price over 3% above average and within 3% of the high or higher is a reason to consider waiting. Other well-sampled prices receive a neutral verdict. Supplied quotes are compared separately. The assistant withholds the verdict if the quote differs from the listing. City grocery references do not drive recommendations.

## Release checks

| Ask | Expected behaviour |
|---|---|
| Show phones between ₹10,000 and ₹20,000 | Respect both limits and exclude accessories |
| Should I buy now or wait? | Keep the previous product and report whether the evidence is sufficient |
| What about the 256 GB version? | Replace storage in the previous search |
| Compare two named products | Report any missing match without silently substituting a different model |
| Amul Taaza milk 500 ml in 560102 | Show scoped grocery evidence and distinguish a city reference from a local offer |
| 500 g for ₹80 vs 1 kg for ₹150 | Compute comparable unit prices from supplied numbers |
| How do I update Haggle Companion? | Match the downloadable version and give reload instructions |
