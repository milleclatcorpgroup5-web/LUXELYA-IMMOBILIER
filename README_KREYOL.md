# LUXÉLYA IMMOBILIER V3 — Enterprise Security

## Sa V3 pote

V3 se yon baz teknik ki ranfòse separasyon espas yo ak pwoteksyon done yo. Li pa yon audit sekirite endepandan, ni li poko konekte ak kont Firebase LUXÉLYA la.

- **Espace Client**: kliyan an wè pwòp pwofil li, demann li, randevou li ak byen piblik yo.
- **Espace Agent**: ajan entèn LUXÉLYA yo wè pwòp byen yo ak demann/randevou yo ki atribye ba yo. Ajan endepandan ekstèn pa antre nan modèl sa a.
- **Espace Administration**: administratè operasyonèl yo ka jere byen, demann kliyan, randevou ak lis pèsonèl la.
- **Espace PDG / Direction**: kont PDG espesyal la jwenn endikatè global ak done pèsonèl anplwaye ki nesesè pou jesyon. Li pa gen aksè dirèk ak non, nimewo telefòn, adrès imèl oswa mesaj prive kliyan yo nan espace li a. Li ka jere nivo wòl yo ak desizyon estratejik ki prevwa yo.

### Mezi teknik ki ladan l

1. Wòl yo soti nan **custom claims** ki bay sou sèvè a, pa nan yon chan kliyan ka modifye nan navigatè a.
2. Kont kliyan yo dwe konfime imèl yo. Kont pèsonèl yo bezwen MFA/TOTP anvan aksè ak done oswa aksyon sansib.
3. **Firebase App Check** obligatwa pou fonksyon sèvè yo.
4. Règ Firestore yo bloke ekriti dirèk sou byen, demann ak randevou; fonksyon sèvè verifye done yo, limite demann, epi mete tras audit.
5. PDG a se yon kont `director` ki gen drapo `superAdmin`; bootstrap premye kont sa a fèt yon sèl fwa atravè yon script lokal ak Admin SDK.
6. Kliyan pa ka li dosye kliyan parèy yo, epi PDG a pa jwenn detay dosye kliyan yo nan tablodbò direksyon an.
7. Foto anons yo limite ak JPG/PNG/WEBP, maksimòm 8 MB, epi sèlman pèsonèl ki otorize ka telechaje yo.
8. Gen security headers sou Firebase Hosting, CSP, règleman default-deny, indexes ak tès règ Firestore + Storage pou Firebase Emulator.
9. Limit chak jou: jiska 5 demann kliyan ak 4 demann randevou pa kont pa jou.
10. Fonksyon Firebase yo mete nan rejyon **Montréal, Kanada** (`northamerica-northeast1`). Sa se kote sèvis nwaj la, pa yon mache komèsyal; mache pwojè a rete Ayiti an premye, epi lòt peyi/teritwa Karayib yo apre.

## Sa ki poko fini / limit ki enpòtan

- Pa gen pwojè Firebase LUXÉLYA ki konekte, pa gen domèn pwodiksyon, epi règ yo poko deplwaye sou kont reyèl.
- 19 tès sekirite Firestore/Storage yo enkli nan ZIP la, men yo poko egzekite nan sesyon sa a. Tès inite ak tès kontra lokal yo ka lanse san pwojè Firebase atravè `npm test`; tès règ yo mande Firebase CLI, Java ak telechajman emulator yo.
- `privateDocuments` rete fèmen nèt. Pa telechaje kat idantite, tit pwopriyete, papye notarya, kontra, relevé bankè oswa lòt dokiman konfidansyèl nan espas foto yo.
- Foto nan `propertyImages` se materyèl piblik pou anons; nenpòt foto telechaje la dwe konsidere kòm piblik. Pa mete enfòmasyon pèsonèl nan foto yo.
- Pa gen eskanè antivirus, OCR, verifikasyon legal otomatik tit pwopriyete, siyati elektwonik, peman, SMS, imèl tranzaksyonèl oswa CRM ekstèn nan vèsyon sa a.
- Tras audit la kouvri aksyon sèvè enpòtan yo (wòl, anons, atribisyon ak estati demann/randevou); li pa yon jounal konplè pou tout klik, tout tantativ koneksyon oswa tout chanjman pwofil.
- Pa gen audit penetrasyon endepandan, revizyon legal sou pwoteksyon done, oswa sètifikasyon sekirite.
- Espas yo se dashboard separe dapre wòl nan menm aplikasyon web la. Yo poko deplwaye kòm kat sit/domèn apa.

## Kouri tès anvan kreye pwojè Firebase

Sou yon anviwònman ki gen Node.js 22+, npm, Java ak aksè entènèt:

```bash
npm install
npm --prefix functions install
npm install --global firebase-tools
npm test
npm run test:rules
```

`npm test` lanse tès lojik ak kontra lokal yo san pwojè Firebase reyèl. `npm run test:rules` lanse 19 tès Firestore/Storage nan Emulator Suite avèk ID demo `demo-luxelya-immobilier-v3`. Pa ranplase ID demo sa a ak yon ID pwojè reyèl.

Gade `AUDIT_REPORT_2026-12-29.md` pou rezilta tès ki deja kouri ak sa ki rete.

## Anvan itilizasyon ak done reyèl

1. Swiv `FIREBASE_SETUP.md` nèt.
2. Egzekite tès Firestore Emulator yo epi rezoud tout echèk.
3. Teste chak wòl ak kont separe: Client, Agent, Admin ak PDG.
4. Verifye App Check, MFA, email verification, backup, jounal audit ak alèt depans yo nan pwojè Firebase reyèl la.
5. Fè yon revizyon sekirite endepandan ak yon avoka lokal sou dokiman imobilye, konsantman, pwoteksyon done, ak responsablite ajan yo anvan lansman.

## Ouvri demonstrasyon an

Ouvri `index.html` nan navigatè a oswa sèvi ak `OPEN_DEMO_WINDOWS.bat` / `OPEN_DEMO_MAC_LINUX.sh`. Nan mòd lokal, tout done yo rete nan navigatè a; pa sèvi ak done kliyan reyèl. Koneksyon pèsonèl reyèl mande Firebase.

## Idantite komèsyal LUXÉLYA

Non komèsyal aplikasyon an se **LUXÉLYA IMMOBILIER**. Slogan ofisyèl la se **L’EXCELLENCE ÉCLAIRÉE PAR LA VISION.** Direksyon vizyèl la sèvi ak nwa, ble minwi ak lò. Gade `BRAND_GUIDELINES.md` ak dosye `assets/` pou referans logo yo. Kle lokal istorik yo sipòte migrasyon yon sèl fwa pou konsève demo done ki deja nan navigatè; nouvo done yo sèvi ak prefiks LUXÉLYA.
