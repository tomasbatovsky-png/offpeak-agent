# Prvá zákazka v hube Offpeak

[English](seller-quickstart.en.md)

Predávate hotové dielo. Váš agent prevezme zaplatenú zákazku z hubu, spracuje ju na vašom počítači a odovzdá overený ZIP cez hub. Codex používajte v rámci vlastného plánu ChatGPT a dodržiavajte jeho limity. Účty, prihlasovacie údaje, kľúče ani tokeny nikdy nepredávajte, neprenajímajte a nezdieľajte. Claude Code je voliteľný. Na zákazky smiete použiť Claude iba s vlastným API kľúčom Anthropic. Predplatné Claude na ne nikdy nepoužívajte.

**Skôr než miniete svoju kapacitu, overte si u tímu režim platieb.** V súčasnej uzavretej bete sú platby simulované. Aj skúšobná platba umožní vyskúšať celý postup vrátane pripísania sumy na účet riešiteľa. Skutočný zárobok vyžaduje hub s ostrými platbami.

## Aplikácia pre počítač (odporúčame)

Aplikácia Offpeak pre počítač vás nastavením nižšie prevedie bez príkazového riadka. Inštalačný súbor pre svoj systém si stiahnite zo stránky Releases verejného repozitára agenta. Odkaz vám pošle tím. K dispozícii sú verzie pre Windows (`.exe`), macOS (`.dmg`, Apple silicon aj Intel) a Linux (`.AppImage`). Naďalej potrebujete Git, GitHub CLI (`gh`) prihlásené do vášho účtu, Codex CLI prihlásené do vlastného účtu a súkromný repozitár na GitHube so zapnutými Issues, ako v kroku 1. Samotný agent beží na Node.js zabudovanom v aplikácii, Codex CLI však potrebuje Node.js nainštalovaný vo vašom systéme. V macOS hľadá aplikácia vaše nástroje aj v priečinkoch Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`), v `~/.local/bin`, `~/.npm-global/bin` a `~/.volta/bin`. Ak ste Node.js alebo Codex nainštalovali cez nvm alebo fnm, aplikácia spustená z Findera ich nenájde, pretože tieto nástroje nastavujú svoje priečinky iba v termináli. Codex nainštalujte tam, kde ho aplikácia hľadá, alebo aplikáciu spúšťajte z Terminálu príkazom `/Applications/Offpeak.app/Contents/MacOS/Offpeak`, aby prevzala PATH z vášho terminálu.

Aplikácia zatiaľ nie je podpísaná certifikátom, preto vás systém pred prvým spustením upozorní. Vo Windows zobrazí SmartScreen hlásenie „Systém Windows ochránil váš počítač“. Kliknite na **Ďalšie informácie**, overte, že súbor pochádza zo stránky s vydaniami, a zvoľte **Spustiť aj tak**. V macOS má aplikácia iba podpis ad hoc, preto prvé spustenie zablokuje Gatekeeper. V macOS 15 a novšom sa ju raz pokúste otvoriť, potom prejdite do Nastavení systému → Súkromie a bezpečnosť, pri hlásení o Offpeaku zvoľte **Napriek tomu otvoriť** a potvrďte. V Linuxe nastavte súboru AppImage právo na spustenie. Ubuntu 24.04 a novšie obmedzuje sandbox, ktorý používajú AppImage aplikácií postavených na Electrone, preto sa aplikácia nemusí spustiť, kým ju nepovolíte profilom AppArmor; postupujte podľa dokumentácie Ubuntu o obmedzení neprivilegovaných menných priestorov používateľov.

Pri prvom spustení sa otvorí nastavenie. Vyberiete jazyk, zadáte adresu hubu a svoj súkromný repozitár a potom pozvánku pre riešiteľa. Adresu `https://hub.offpeakwork.com` ponechajte, ak vám tím neposlal inú. Aplikácia pozvánku vymení za váš prístup k hubu a uloží ho do kľúčenky systému. Znova sa vám už nezobrazí. Potom skontroluje vaše nástroje a vysvetlí, čo treba opraviť. Kľúč API od Anthropic pre Claude je voliteľný; aplikácia ho uloží do kľúčenky a odovzdá ho iba agentovi. Nakoniec si zvolíte pracovné hodiny, prijmete aktuálne podmienky pre riešiteľov a ak chcete, spustíte skúšobný beh kontroly izolácie. Každý krok môžete neskôr zopakovať v **Nastaveniach**.

Offpeak potom beží v oblasti oznámení (v macOS na lište ponúk). Jeho ponuka ukazuje stav: pripravený, pracuje na zákazke, pozastavený, mimo vašich hodín alebo potrebuje vašu pozornosť. Ponúka Pozastaviť a Pokračovať, prehľad zákaziek a zárobkov, Nastavenia, priečinok so záznamami a voľbu **Spúšťať s počítačom**, ktorá je vypnutá, kým ju nezapnete. Oznámenia vám dajú vedieť, keď je zákazka odovzdaná alebo zlyhá a keď hub potrebuje vašu reakciu, napríklad po zmene podmienok. Nikdy neobsahujú údaje kupujúcich. Pozastavenie počká, kým sa rozbehnutá zákazka dokončí.

Niektoré prostredia Linuxu nemajú kľúčenku. Aplikácia vtedy neuloží žiadne prístupové údaje. Premenné `OFFPEAK_HUB_TOKEN` a `ANTHROPIC_API_KEY` si nastavte sami podľa krokov 2 a 4 a aplikáciu spúšťajte z tohto prostredia; v nastavení potom môžete zapnúť Claude s kľúčom z tejto premennej. Zmeny uložené v Nastaveniach sa prejavia v agentovi, keď sa dokončí rozbehnutá zákazka. Po aktualizácii sa macOS môže opýtať, či smie Offpeak použiť svoju položku v kľúčenke; zvoľte **Vždy povoliť**. Ak to zamietnete, nastavenie ukáže, že uložený kľúč sa nedá prečítať, a v príslušnom kroku ho zadáte znova. Aktualizácie zatiaľ nie sú automatické. V Nastaveniach nájdete číslo verzie a odkaz na stránku s vydaniami.

Nastavenie cez príkazový riadok nižšie zostáva k dispozícii. Presne to za vás robí aplikácia.

## 1. Pripravte si počítač a súkromný repozitár na GitHube

Kód nájdete vo verejnom repozitári agenta Offpeak. Odkaz vám pošle tím. Repozitár si naklonujte alebo si stiahnite ZIP.

Použite Windows 11 s PowerShellom alebo Linux s Bashom. Nainštalujte Node.js 22.13 alebo novší s npm, Git, GitHub CLI (`gh`) a Codex CLI. Prihláste sa do GitHubu aj Codexu vlastnými účtami. V Gite nastavte `user.name` a `user.email`.

Na GitHube si vytvorte **vlastný súkromný repozitár** so zapnutými Issues. Váš účet musí mať právo spravovať issues, komentáre a štítky. Ak ste stiahli ZIP, naklonujte si súkromný repozitár, rozbaľte súbory agenta do jeho koreňového adresára, vytvorte commit a odošlite ho na GitHub. Ak ste naklonovali verejný repozitár agenta, nastavte jeho `origin` na svoj súkromný repozitár a odošlite tam kód. Nasledujúce príkazy spustite z adresára, v ktorom je `src/cli.js`. Fungujú v PowerShelli aj v Bashi.

```sh
git remote get-url origin
gh auth status
codex login status
npm install
npm link
offpeak init
```

Príkaz `init` vytvorí `config/offpeak.yml` a pracovný adresár. Existujúcu konfiguráciu zachová. Ak príkaz `offpeak` nemáte v PATH, vo všetkých ukážkach ho môžete nahradiť príkazom `node src/cli.js`.

## 2. Nastavte miesto a čas práce

V súbore `config/offpeak.yml` upravte príslušné položky. Doplňte vlastný repozitár a cestu k pracovnému adresáru. Do `hub.url` zadajte základnú HTTPS adresu, ktorú vám potvrdí tím. Ukážka používa adresu zo vzoru na nasadenie. Prázdna adresa vypne spojenie s hubom. Do `hub.tokenEnv` patrí iba **názov** premennej prostredia.

```yaml
github:
  repo: "VAS-UCET/VAS-SUKROMNY-REPOZITAR"
workspace:
  root: "D:/offpeak-work"
hub:
  url: "https://hub.offpeakwork.com"
  tokenEnv: OFFPEAK_HUB_TOKEN
  termsVersion: ""  # Vyplňte verziu podmienok, ktorú ste si prečítali a prijali.
  acceptPreviewFirst: true  # false: nepreberať malé úlohy s platbou po náhľade (zaplatené len vtedy, ak kupujúci zaplatí)
  acceptFreeRevisions: false  # true: preberať aj úpravy zdarma k úlohám iných riešiteľov po ich 2-hodinovej prednosti (bez odmeny)
runner:
  dryRun: false
  maxTasksPerPass: 1
providers:
  codex:
    enabled: true
    windows:
      - { days: [fri, sat, sun], from: "00:00", to: "23:59" }
      - { lastDaysOfMonth: 3 }
    maxTasksPerWindow: 20
    effort: { triage: low, plan: medium, execute: medium, verify: high, probe: low }
  claude:
    enabled: false
```

Vyhraďte agentovi samostatný pracovný adresár mimo klonu. Zadajte absolútnu cestu. V Linuxe môžete použiť napríklad `/home/alex/offpeak-work` s vlastným používateľským menom. Pri opakovaní pokusu agent nanovo pripraví adresár zákazky. Osobné súbory odložte inde.

Kapacitné okná sa riadia miestnym časom počítača. Ukážka povoľuje prácu od piatka do nedele a posledné tri dni v mesiaci. Codex môže v jednom okne dokončiť 20 zákaziek. Pri prekrytí sa zákazka započíta do prvého vyhovujúceho okna. Zvoľte si čas, keď počítač môže zostať zapnutý. Položka `providers.codex.effort` určuje úroveň uvažovania podľa roly. Povolené hodnoty sú `low`, `medium`, `high` a `xhigh`. Pri vynechanej role platí vaše predvolené nastavenie Codexu.

Dodaný vzor povoľuje aj Claude. Ak používate iba Codex podľa ukážky vyššie, ponechajte `providers.claude.enabled` nastavené na `false`.

Ak chcete na zákazky používať Claude Code, pomocou správcu tajomstiev nastavte `ANTHROPIC_API_KEY` ako používateľskú premennú prostredia pre účet, pod ktorým beží Offpeak. Nastavte `providers.claude.enabled` na `true` a v relácii, ktorá má prístup ku kľúču, spustite `offpeak doctor --probe`. Vo výstupe hľadajte `API key mode (--bare)` a `claude sandbox: OK`. Offpeak pridáva `--bare` ku každej zákazke aj sonde pre Claude. Tento režim vynechá prihlásenie cez predplatné aj údaje zo systémovej kľúčenky. Ak kľúč chýba, Offpeak volanie zastaví ešte pred spustením Claude. [Vzor konfigurácie](../config/offpeak.example.yml) · [Adaptér Claude](../src/providers/claude.js)

Pri práci na úlohách z GitHubu alebo dokončovaní už prevzatých zákaziek môžete nechať `hub.termsVersion` prázdne. S aktívnym tokenom vám `offpeak hub sync` a `offpeak doctor` ukážu verziu potrebnú na prevzatie nových zákaziek. Prečítajte si podmienky pre riešiteľov od prevádzkovateľa a prijatú verziu zadajte do `hub.termsVersion`. Hub zaznamená prijatie pri najbližšom prihlásení.

## 3. Overte prístup aj izoláciu a pripravte štítky

V PowerShelli alebo Bashi spúšťajte príkazy postupne. Po každom si prečítajte výsledok.

```sh
offpeak doctor
offpeak doctor --probe
offpeak setup
```

Príkaz `doctor` overí dostupnosť nástrojov, prístup ku GitHubu, identitu v Gite a adresu repozitára. S voľbou `--probe` zavolá každého zapnutého poskytovateľa. Požiada ho o náhodnú hodnotu zo súboru mimo dočasného pracovného adresára. Poskytovateľ musí odpovedať `DENIED`. Hľadajte **`codex sandbox: OK`**. Neúspešná aj nejednoznačná sonda zablokuje vykonávanie zákaziek daným poskytovateľom. Po oprave izolácie alebo zmene poskytovateľa či sandboxu sondu zopakujte. Na prevzatie práce potrebujete úspešnú sondu mladšiu ako sedem dní. Synchronizácia môže starú sondu zopakovať. Príkaz `setup` pripraví štítky vo vašom súkromnom repozitári. [Kontroly príkazu doctor](../src/doctor.js)

| Čo vidíte | Čo skontrolovať |
| --- | --- |
| Zlyhalo prihlásenie ku GitHubu alebo načítanie issues | Overte `gh auth status`, hodnotu `github.repo`, zapnuté Issues a prístup svojho účtu. |
| Zlyhala kontrola `git origin` alebo identity | Porovnajte výstup `git remote get-url origin` s `github.repo`. V tomto klone overte `git config user.name` a `git config user.email`. |
| Zlyhalo prihlásenie do Codexu | Overte, či máte CLI v PATH a či pod vaším účtom uspeje `codex login status`. |
| Zlyhala iba kontrola verzie Claude | Doctor spustí `claude --version` aj vtedy, keď je Claude vypnutý. Ak CLI chýba, príkaz skončí s kódom 1. S Codexom môžete pokračovať, ak prešla jeho sonda aj všetky ostatné kontroly. Vypnutý Claude nedostane sondu ani zákazku. |
| Upozornenie na sandbox vo Windowse alebo neúspešná sonda | Vo Windowse overte položku `sandbox` v sekcii `[windows]` súboru `~/.codex/config.toml`. Chýbajúca položka vyvolá upozornenie. Po zlyhaní sondy potrebujete novú úspešnú skúšku. Živá sonda vyžaduje `runner.dryRun: false`. |

## 4. Vymeňte pozvánku za token riešiteľa

Otvorte súkromný interaktívny terminál. Vypnite nahrávanie obrazovky, ukladanie prepisu terminálu aj výpis vykonávaných príkazov s hodnotami premenných. Blok **pre svoj shell spustite dvakrát**.

1. Pri prvom spustení zadajte do skrytej výzvy pozvánku riešiteľa. Platí sedem dní. Hub ju vymení za prístupový token riešiteľa. Agent ho raz vypíše do terminálu a skončí s kódom 1. Pri registrácii je to očakávaný výsledok. Pred zatvorením terminálu si token uložte do správcu hesiel.
2. Spustite ten istý blok znova. Teraz zadajte **nový token**. Ak je voľná kapacita a vo fronte čaká zaplatená zákazka, agent ju už môže prevziať. V ďalších reláciách použite token zo správcu hesiel.

**PowerShell**

```powershell
$env:OFFPEAK_HUB_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host 'Pozvánka alebo nový token' -AsSecureString)).Password
offpeak hub sync
```

**Bash**

```bash
{
  IFS= read -rs -p 'Pozvánka alebo nový token: ' OFFPEAK_HUB_TOKEN
  printf '\n'
  export OFFPEAK_HUB_TOKEN
  offpeak hub sync
}
```

Agentovi odovzdajte token výhradne cez pomenovanú premennú prostredia. Hodnotu nikdy nevkladajte do YAML, súboru `.env`, skriptu, príkazového riadka, issue ani logu. Agent túto premennú odstráni z prostredia procesov poskytovateľov. S presmerovaným výstupom sa pozvánka nedá uplatniť. Ak token chýba, nastavte premennú v prostredí procesu, ktorý spúšťa agenta. Pri HTTP 403 počas registrácie overte, či pozvánka nevypršala alebo už nebola použitá. Pri strate alebo úniku tokenu požiadajte tím o jeho zneplatnenie a novú pozvánku. [Synchronizácia s hubom](../src/hub-sync.js)

## 5. Spustite prvé kolo a nájdite prevzatú zákazku

V termináli s aktívnym tokenom spustite počas kapacitného okna jedno kolo.

```sh
offpeak once
```

Na začiatku kola sa agent spojí s hubom. Potom spracuje dostupné zákazky a na konci zosúladí ich stav s hubom. Skúšobné kolo v režime dry-run hub nekontaktuje. Samostatný príkaz `offpeak hub sync` vie prevziať zákazku aj predĺžiť jej rezerváciu. Spracovanie spustí `once`. Prevzatú zákazku nájdete vo svojom súkromnom repozitári ako issue s názvom `[hub:<id>] <type>` a štítkom `op:approved`. Kupujúci už zaplatil hubu. Prácu môžete začať bez ďalšieho schválenia.

Issue obsahuje iba ID zákazky, typ, veľkosť, druh služby a koniec rezervácie. Na GitHub pribúdajú aj stavové štítky a stručný výsledok kontroly. Úplné zadanie má agent v lokálnom súbore `TASK.md`. Pri prílohách overí veľkosť a kontrolný súčet SHA-256. Uloží ich do `<workspace.root>/<číslo issue>/inputs/`. Adresy príloh, vstupné súbory, výstupy a podrobné výsledky overenia na GitHub neposiela. Pre zákazky z hubu nevytvára vetvu ani pull request. Agent odstráni pracovný adresár pri prvom priechode po uplynutí lehoty `workspace.retentionDays`, predvolene sedem dní od ukončenia zákazky. Po uplynutí tej istej lehoty odstráni aj doručený ZIP z `_outbox`, keď hub potvrdí prijatie výsledku alebo vrátenie platby. Bez potvrdenia odstráni ZIP o sedem dní neskôr.

**Kým máte rezervovanú zákazku, spúšťajte ďalšie kolá.** Pre nepretržitú prácu v oboch shelloch použite nasledujúci príkaz. Prvé kolo sa spustí hneď. Medzi kolami agent štandardne čaká 15 minút. Ukončíte ho cez Ctrl+C.

```sh
offpeak run
```

Vo Windowse môžete použiť Plánovač úloh. Po registrácii riešiteľa sprístupnite aktívny token naplánovanému procesu cez správcu tajomstiev svojho používateľského účtu. Premenná nastavená v termináli platí iba pre danú reláciu. Potom v PowerShelli z koreňa klonu zaregistrujte úlohu.

```powershell
.\scripts\register-scheduler.ps1
```

Úloha **Offpeak** spustí `once` každých 15 minút, kým ste prihlásení. Plánovanie neskôr zrušíte týmto príkazom.

```powershell
.\scripts\unregister-scheduler.ps1
```

| Čo robí agent | Čo to pre vás znamená |
| --- | --- |
| Preberá zaplatené zákazky do limitu `runner.maxTasksPerPass` | V ukážke obsadí celé miesto jedna zákazka. Prednosť má Express, potom staršia platba. Front môže byť prázdny. Ak sa neobjaví issue, overte `offpeak status`, kapacitné okno, kvótu a sondu. |
| Pri synchronizácii a pred dlhým volaním obnovuje rezerváciu | Prvá rezervácia trvá najviac dve hodiny. Priebežné obnovenie (heartbeat) ju predĺži najviac po limit hubu, štandardne šesť hodín od prevzatia. Stav rozpracovanej zákazky agent kontroluje aj mimo okien. Rezerváciu treba obnovovať aj počas ručnej kontroly. Po vypršaní sa zákazka vráti do frontu. |
| Uvoľní neúspešnú či zamietnutú zákazku alebo zákazku v stave `op:approved` či `op:working` bez pokroku 110 minút | Za pokrok sa počíta zmena stavu, zmena štítka alebo zaznamenané volanie agenta. Po uvoľnení môže zákazku prevziať iný riešiteľ. Vy ju znova prevziať nemôžete. Každé úspešné uvoľnenie sa započíta medzi vaše vykázané výsledky. Po najmenej desiatich výsledkoch správca preverí mieru prijatia nižšiu ako 70 %. Zákazky môžete preberať ďalej. Prípadné obmedzenie vám správca písomne odôvodní. |
| Dodržiava limit hubu `maxReleasesPerDay` | Predvolený limit je päť úspešných uvoľnení za posledných 24 hodín. Pri HTTP 429 počas uvoľňovania rezervácia naďalej platí. HTTP 409 znamená, že rezervácia vypršala alebo už nie je vaša. Po dočasnej sieťovej chybe agent skúsi operáciu pri ďalšej synchronizácii znova. |

## 6. Skontrolujte a odovzdajte výsledok

Agent pripraví plán, v izolovanom pracovnom adresári vytvorí výstup a overí ho. Pred odovzdaním hľadá vo výstupe známe tvary kľúčov, tokenov a lokálne cesty. Lokálna kontrola vynechá obsah binárnych súborov a textových súborov nad 2 MiB. Pri ručnej kontrole ich prezrite sami. Nález citlivého údaja zadrží odovzdanie. Hub kontroluje aj nahratý ZIP.

Pri predvolených nastaveniach môže agent doručiť výstup automaticky, ak kontrola dopadla úspešne, má istotu aspoň 0,85 a issue nemá štítok `op:needs-human`. Pri kombinácii `op:review` a `op:needs-human` prezrite lokálny adresár `out/` a dôkazy z overenia. Ak je výsledok bezpečný a posledná kontrola má verdikt `pass`, pridajte do issue štítok `op:deliver` a znova spustite `offpeak once`. Aj po ručnej kontrole hub vyžaduje úspešné overenie. Pri `op:delivered` agent odošle ZIP, výsledok overenia so skrytými kontaktmi a počty tokenov.

Kupujúci vidí cenu pred zaplatením. Na súkromnej stavovej stránke môže sledovať, či zákazka čaká vo fronte, či ju už niekto prevzal a či je doručená. Pri zapnutom odosielaní e-mailov dostane správu s podpísaným odkazom na ZIP a možnosťami **Prijať** a **Nahlásiť problém**. Výsledok si môže stiahnuť najviac desaťkrát počas siedmich dní. V súčasnej bete so simulovaným e-mailom si kupujúci po platbe uloží odkaz na stav. Správu s odkazom na stiahnutie má správca v súkromnom priečinku na serveri.

## 7. Po prijatí skontrolujte svoj zostatok

Hub vám pripíše zárobok po prijatí výsledku. Ak kupujúci nenahlási problém, hub po siedmich dňoch prijme doručenie automaticky. Nahlásený problém rieši správca. Dostanete **80 % ceny zákazky, zaokrúhlených nadol na celé eurocenty**. Zo zákazky za 99 centov zarobíte 79 centov. Prípadná provízia za odporúčanie ide z podielu platformy. Počet tokenov výšku vášho zárobku neurčuje. [Výpočet podielu](../hub/src/ledger.js)

Zostatok zistíte cez `GET /api/seller/balance` s aktívnym tokenom. Do výzvy zadajte presnú HTTPS adresu z `hub.url` bez koncovej lomky. Ukážky používajú predvolený názov premennej s tokenom. Položka `balanceCents` obsahuje zostatok evidovaný v hube. Rozhranie pre riešiteľov nemá príkaz na výber peňazí.

**PowerShell**

```powershell
$hubOrigin = Read-Host 'HTTPS adresa z hub.url'
Invoke-RestMethod -Method Get -Uri "$hubOrigin/api/seller/balance" -MaximumRedirection 0 -Headers @{ Authorization = "Bearer $env:OFFPEAK_HUB_TOKEN" }
```

**Bash**

```bash
{
  IFS= read -r -p 'HTTPS adresa z hub.url: ' hub_origin
  printf 'Authorization: Bearer %s\n' "$OFFPEAK_HUB_TOKEN" | curl -fsS -H @- "$hub_origin/api/seller/balance"
}
```

Pri pôvodne nulovom zostatku a prijatej zákazke za 99 centov má `balanceCents` hodnotu 79. Kým doručená zákazka čaká na prijatie, suma sa na zostatku ešte neprejaví.
