// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/generate-package-welsh.js
//
// The Welsh of each sentence that company-register.js makes from a code, by the sentence's id. A
// page that has siteText answers with its own copy of these.

export const GENERATE_PACKAGE_WELSH = {
  "spreadsheets.generate.difference-capital":
    "Mae'r cyfrifon a ffeiliwyd yn dangos £{filed} o gyfalaf cyfranddaliadau a alwyd a'r datganiad cyfalaf £{stated}. Mae'r balans agoriadol yn cymryd y ffigur a ffeiliwyd; mae cyfranddaliadau a ddyroddwyd neu a brynwyd yn ôl ar ôl diwedd y flwyddyn yn llinell yn y cyfnod newydd.",
  "spreadsheets.generate.difference-capital-currency":
    "Mae'r datganiad cyfalaf mewn {currency}, nid GBP, felly nid yw'r llyfr yn cynnwys unrhyw aelodau.",
  "spreadsheets.generate.difference-first-period": "Nid yw'r cwmni wedi ffeilio unrhyw gyfrifon, felly mae'r llyfr yn dechrau'n wag.",
  "spreadsheets.generate.difference-first-period-issued":
    "Nid yw'r cwmni wedi ffeilio unrhyw gyfrifon, felly mae'r llyfr yn dechrau'n wag. Mae'r datganiad cyfalaf yn rhoi £{issued} o gyfalaf cyfranddaliadau a ddyroddwyd; cofnodwch ef ar y dyddiad corffori.",
  "spreadsheets.generate.difference-holding": "{shareClass}, {holder}, {shares}",
  "spreadsheets.generate.difference-holding-class":
    "Mae'r llyfr yn gadael daliad allan: {holding}, mewn dosbarth nad yw'r llyfr yn ei gynnwys.",
  "spreadsheets.generate.difference-holding-no-class": "dosbarth heb enw",
  "spreadsheets.generate.difference-holding-no-holder": "Mae'r llyfr yn gadael daliad allan: {holding}, heb ddeiliad.",
  "spreadsheets.generate.difference-holding-no-name": "dim deiliad wedi'i enwi",
  "spreadsheets.generate.difference-holding-no-shares": "dim nifer o gyfranddaliadau",
  "spreadsheets.generate.difference-holding-not-whole":
    "Mae'r llyfr yn gadael daliad allan: {holding}, nad yw'n nifer cyfan o gyfranddaliadau.",
  "spreadsheets.generate.difference-holding-places":
    "Mae'r llyfr yn gadael daliad allan: {holding}, y tu hwnt i {count} lle y gofrestr aelodau.",
  "spreadsheets.generate.difference-holding-shares-one": "{count} cyfranddaliad",
  "spreadsheets.generate.difference-holding-shares": "{count} o gyfranddaliadau",
  "spreadsheets.generate.difference-no-capital":
    "Nid oes datganiad cyfalaf i roi gwerth pob cyfranddaliad, felly nid yw'r llyfr yn rhestru unrhyw aelodau.",
  "spreadsheets.generate.difference-no-capital-package":
    "Nid oes datganiad cyfalaf i roi gwerth pob cyfranddaliad, felly nid yw'r llyfr yn rhestru unrhyw aelodau. Ychwanegwch nhw at y gofrestr aelodau yn y pecyn taenlenni.",
  "spreadsheets.generate.difference-no-figures":
    "Mae'r gofrestr yn dal cyfrifon hyd at {date}, ond ni ellid darllen unrhyw ffigurau ohonynt. Teipiwch y balansau agoriadol o'r cyfrifon a ffeiliwyd.",
  "spreadsheets.generate.difference-no-members": "Ni chwiliwyd am y cyfranddalwyr, felly nid yw'r llyfr yn rhestru unrhyw aelodau.",
  "spreadsheets.generate.difference-no-members-package":
    "Ni chwiliwyd am y cyfranddalwyr, felly nid yw'r llyfr yn rhestru unrhyw aelodau. Ychwanegwch nhw at y gofrestr aelodau yn y pecyn taenlenni.",
  "spreadsheets.generate.difference-no-role": "dim rôl",
  "spreadsheets.generate.difference-officer-places": "mae {name} ({role}) y tu hwnt i {count} lle y daflen swyddogion",
  "spreadsheets.generate.difference-officer-role": "mae gan {name} ({role}) rôl nad yw'r llyfr yn ei chynnwys",
  "spreadsheets.generate.difference-officers-left-out-one": "Mae'r llyfr yn gadael {count} swyddog allan: {officers}.",
  "spreadsheets.generate.difference-officers-left-out": "Mae'r llyfr yn gadael {count} o swyddogion allan: {officers}.",
  "spreadsheets.generate.difference-period":
    "Mae'r cyfnod yn rhedeg o {start} i {end}, nad yw'n ddeuddeg mis cyfan. Mae ffeil y llyfr ar gael; nid yw'r pecyn taenlenni ar gael.",
  "spreadsheets.generate.difference-periods-between-no-figures":
    "Mae'r llyfr yn gorffen ar {end}, ar ôl diwedd cyfnod nesaf y gofrestr, {nextEnd}. Nid oes gan y gofrestr gyfrifon o {from} i {to}, felly teipiwch y balansau agoriadol ar {to}.",
  "spreadsheets.generate.difference-periods-between-opening":
    "Mae'r llyfr yn gorffen ar {end}, ar ôl diwedd cyfnod nesaf y gofrestr, {nextEnd}. Y balansau agoriadol yw rhai'r cyfrifon hyd at {accountsEnd}, yr olaf ar y gofrestr, felly nid yw'r hyn a wnaeth y cwmni o {from} i {to} ynddynt. Cywirwch nhw o gyfrifon y cyfnod hwnnw.",
  "spreadsheets.generate.difference-share-classes-every":
    "Nifer dosbarthiadau cyfranddaliadau'r cwmni yw {count} ac mae'r llyfr yn nodi un gwerth enwol, felly mae'n dal aelodau pob dosbarth.",
  "spreadsheets.generate.difference-share-classes-largest":
    "Nifer dosbarthiadau cyfranddaliadau'r cwmni yw {count} ac mae'r llyfr yn nodi un gwerth enwol, felly mae'n dal aelodau'r dosbarth â'r gwerth enwol mwyaf.",
  "spreadsheets.generate.difference-shareholders-date":
    "Nodir yr aelodau fel yr oeddent ar {date}; nid yw cyfranddaliadau a ddyroddwyd, a brynwyd yn ôl neu a drosglwyddwyd ers hynny yn y llyfr.",
  "spreadsheets.generate.difference-shareholders-no-date":
    "Nodir yr aelodau fel yr oeddent ar ddyddiad nad yw'r gofrestr yn ei roi; nid yw cyfranddaliadau a ddyroddwyd, a brynwyd yn ôl neu a drosglwyddwyd ers hynny yn y llyfr.",
  "spreadsheets.generate.difference-shareholdings-total":
    "Cyfanswm daliadau'r cyfranddaliadau {shareClass} yw {held} ac mae'r datganiad cyfalaf yn rhoi {stated}.",
  "spreadsheets.generate.refusal-accounts-of-other-company":
    "Mae'r cyfrifon a ffeiliwyd ar gyfer cwmni {filedNumber}, nid {companyNumber}.",
  "spreadsheets.generate.refusal-accounts-period-end":
    "Mae'r cyfrifon a ffeiliwyd yn gorffen ar {filedEnd}; mae'r cyfnod nesaf yn dechrau ar {start}, felly rhaid iddynt orffen ar {expectedEnd}.",
  "spreadsheets.generate.refusal-company-name-missing": "Nid yw Tŷ'r Cwmnïau yn rhoi enw ar gyfer y cwmni hwn.",
  "spreadsheets.generate.refusal-company-number-format":
    "Nid yw rhif y cwmni {companyNumber} yn wyth digid nac yn ddwy lythyren a chwe digid.",
  "spreadsheets.generate.refusal-company-number-missing": "Nid yw Tŷ'r Cwmnïau yn rhoi rhif ar gyfer y cwmni hwn.",
  "spreadsheets.generate.refusal-period-end-before-register":
    "Mae diwedd y cyfnod, {periodEnd}, cyn diwedd cyfnod nesaf y gofrestr, {nextEnd}.",
  "spreadsheets.generate.refusal-period-end-format": "Nid yw diwedd y cyfnod, {periodEnd}, yn ddyddiad.",
  "spreadsheets.generate.refusal-period-end-missing": "Nid yw'r gofrestr yn rhoi diwedd ar gyfer y cyfnod cyfrifyddu nesaf.",
  "spreadsheets.generate.refusal-period-reversed": "Mae'r cyfnod yn dechrau ar {start}, ar ôl ei ddiwedd ar {end}.",
  "spreadsheets.generate.refusal-period-start-missing": "Nid yw'r gofrestr yn rhoi dechrau ar gyfer y cyfnod cyfrifyddu nesaf.",
  "spreadsheets.generate.refusal-profile-missing": "Nid yw Tŷ'r Cwmnïau yn rhoi unrhyw fanylion am y cwmni hwn.",
  "spreadsheets.generate.refusal-tax-rates-not-loaded":
    "Ni lwythodd y cyfraddau treth ar gyfer y flwyddyn a ddaeth i ben ar {end}. Gwiriwch eich cysylltiad, yna rhowch gynnig arall arni.",
  "spreadsheets.generate.refusal-tax-year-missing":
    "Nid oes gan yr adeiladwr pecynnau gyfraddau treth ar gyfer y flwyddyn a ddaeth i ben ar {end}.",
  "spreadsheets.generate.role-cic-manager": "rheolwr cwmni buddiannau cymunedol",
  "spreadsheets.generate.role-corporate-director": "cyfarwyddwr corfforaethol",
  "spreadsheets.generate.role-corporate-llp-designated-member": "aelod dynodedig corfforaethol o bartneriaeth atebolrwydd cyfyngedig",
  "spreadsheets.generate.role-corporate-llp-member": "aelod corfforaethol o bartneriaeth atebolrwydd cyfyngedig",
  "spreadsheets.generate.role-corporate-manager-of-an-eeig": "rheolwr corfforaethol Grŵp Buddiannau Economaidd Ewropeaidd",
  "spreadsheets.generate.role-corporate-managing-officer": "swyddog rheoli corfforaethol",
  "spreadsheets.generate.role-corporate-member-of-a-management-organ": "aelod corfforaethol o organ reoli",
  "spreadsheets.generate.role-corporate-member-of-a-supervisory-organ": "aelod corfforaethol o organ oruchwylio",
  "spreadsheets.generate.role-corporate-member-of-an-administrative-organ": "aelod corfforaethol o organ weinyddol",
  "spreadsheets.generate.role-corporate-nominee-director": "cyfarwyddwr enwebedig corfforaethol",
  "spreadsheets.generate.role-corporate-nominee-secretary": "ysgrifennydd enwebedig corfforaethol",
  "spreadsheets.generate.role-corporate-secretary": "ysgrifennydd corfforaethol",
  "spreadsheets.generate.role-director": "cyfarwyddwr",
  "spreadsheets.generate.role-general-partner-in-a-limited-partnership": "partner cyffredinol mewn partneriaeth gyfyngedig",
  "spreadsheets.generate.role-judicial-factor": "ffactor barnwrol",
  "spreadsheets.generate.role-limited-partner-in-a-limited-partnership": "partner cyfyngedig mewn partneriaeth gyfyngedig",
  "spreadsheets.generate.role-llp-designated-member": "aelod dynodedig o bartneriaeth atebolrwydd cyfyngedig",
  "spreadsheets.generate.role-llp-member": "aelod o bartneriaeth atebolrwydd cyfyngedig",
  "spreadsheets.generate.role-manager-of-an-eeig": "rheolwr Grŵp Buddiannau Economaidd Ewropeaidd",
  "spreadsheets.generate.role-managing-officer": "swyddog rheoli",
  "spreadsheets.generate.role-member-of-a-management-organ": "aelod o organ reoli",
  "spreadsheets.generate.role-member-of-a-supervisory-organ": "aelod o organ oruchwylio",
  "spreadsheets.generate.role-member-of-an-administrative-organ": "aelod o organ weinyddol",
  "spreadsheets.generate.role-nominee-director": "cyfarwyddwr enwebedig",
  "spreadsheets.generate.role-nominee-secretary": "ysgrifennydd enwebedig",
  "spreadsheets.generate.role-person-authorised-to-accept": "person a awdurdodwyd i dderbyn cyflwyniad dogfennau",
  "spreadsheets.generate.role-person-authorised-to-represent": "person a awdurdodwyd i gynrychioli'r cwmni",
  "spreadsheets.generate.role-person-authorised-to-represent-and-accept":
    "person a awdurdodwyd i gynrychioli'r cwmni a derbyn cyflwyniad dogfennau",
  "spreadsheets.generate.role-receiver-and-manager": "derbynnydd a rheolwr",
  "spreadsheets.generate.role-secretary": "ysgrifennydd",
  "spreadsheets.generate.difference-corporation-tax-owed":
    "{year}: mae'r llyfr yn dangos {bookAmount} o Dreth Gorfforaeth yn ddyledus a'r ffeil {fileAmount}.",
  "spreadsheets.generate.difference-corporation-tax-worked":
    "{year}: mae'r llyfr yn cyfrifo {bookAmount} o Dreth Gorfforaeth; mae'r ffeil yn nodi {fileAmount}. Mae'r cyfrifon a ffeiliwyd yn cadw ffigur y ffeil.",
  "spreadsheets.generate.difference-current-year": "Y flwyddyn gyfredol",
  "spreadsheets.generate.difference-depreciation":
    "{year}: nid yw tâl dibrisiant o {amount} yn perthyn i unrhyw ased a ddaliwyd ar ddechrau'r flwyddyn.",
  "spreadsheets.generate.difference-disposal": "{year}: ni chofnodir gwarediad o {amount} o werth llyfr net heb unrhyw enillion.",
  "spreadsheets.generate.difference-fixed-assets-fall":
    "{year}: mae'r asedau sefydlog yn gostwng {amount} yn fwy na'r tâl a'r gwarediadau yn y nodyn asedau sefydlog.",
  "spreadsheets.generate.difference-fixed-assets-opening":
    "{year}: mae'r nodyn asedau sefydlog yn agor ar werth llyfr net o {noteValue} ac mae mantolen y flwyddyn flaenorol yn nodi asedau sefydlog o {balanceSheetValue}; mae'r dyddlyfr agoriadol yn cofnodi'r bwlch o {gap} yn y cyfrif elw a cholled.",
  "spreadsheets.generate.difference-net-assets": "{year}: asedau net y llyfr yw {bookAmount} a rhai'r ffeil {fileAmount}.",
  "spreadsheets.generate.difference-prior-year": "Y flwyddyn flaenorol",
  "spreadsheets.generate.difference-profit-and-loss": "{year}: cyfrif elw a cholled y llyfr yw {bookAmount} ac un y ffeil {fileAmount}.",
  "spreadsheets.generate.difference-profit-before-tax": "{year}: elw cyn treth y llyfr yw {bookAmount} ac un y ffeil {fileAmount}.",
  "spreadsheets.generate.difference-stocks":
    "{year}: mae'r ffeil yn nodi newid mewn stociau o {change} a'i mantolenni symudiad stoc o {movement}.",
  "spreadsheets.generate.unreadable-accounts-alone": "Agorwch y ffeiliau cyfrifon ar eu pen eu hunain.",
  "spreadsheets.generate.unreadable-balance-capital-and-reserves":
    "Nid yw'r fantolen ar gyfer {year} yn mantoli: mae asedau sefydlog ynghyd ag asedau cyfredol llai credydwyr yn rhoi {worked}, ac mae'r ffeil yn nodi cyfalaf a chronfeydd wrth gefn o {stated}.",
  "spreadsheets.generate.unreadable-balance-net-assets":
    "Nid yw'r fantolen ar gyfer {year} yn mantoli: mae asedau sefydlog ynghyd ag asedau cyfredol llai credydwyr yn rhoi {worked}, ac mae'r ffeil yn nodi asedau net o {stated}.",
  "spreadsheets.generate.unreadable-capital-and-reserves-lines":
    "Ar gyfer {year}, mae cyfalaf a chronfeydd wrth gefn o {stated} yn wahanol i'r llinellau oddi tano, sy'n dod i {lines}.",
  "spreadsheets.generate.unreadable-companies-differ": "Mae'r ffeiliau ar gyfer cwmnïau gwahanol ({numbers}).",
  "spreadsheets.generate.unreadable-context-incomplete": "Mae gan y ffeil gyd-destun (‘{id}’) heb endid na chyfnod.",
  "spreadsheets.generate.unreadable-contexts-differ": "Mae'r ffeiliau'n diffinio'r cyd-destun ‘{id}’ yn wahanol.",
  "spreadsheets.generate.unreadable-creditors-lines":
    "Ar gyfer {year}, mae credydwyr o fewn blwyddyn o {stated} yn wahanol i'r llinellau oddi tano, sy'n dod i {lines}.",
  "spreadsheets.generate.unreadable-creditors-no-maturity":
    "{year}: nid yw'r credydwyr o {amount} yn nodi pryd y maent yn ddyledus, ac nid yw asedau cyfredol net y ffeil na chyfanswm ei hasedau llai rhwymedigaethau cyfredol yn eu gosod o fewn blwyddyn.",
  "spreadsheets.generate.unreadable-current-assets-lines":
    "Ar gyfer {year}, mae asedau cyfredol o {stated} yn wahanol i'r llinellau oddi tano, sy'n dod i {lines}.",
  "spreadsheets.generate.unreadable-current-year": "y flwyddyn gyfredol",
  "spreadsheets.generate.unreadable-date-format": "Nid yw'r dyddiad ‘{text}’ yn cyd-fynd â'r fformat ‘{format}’.",
  "spreadsheets.generate.unreadable-dormant": "Mae'r ffeil hon ar gyfer cwmni segur; defnyddiwch y dudalen cyfrifon segur.",
  "spreadsheets.generate.unreadable-fact-context-missing":
    "Mae'r ffaith {fact} yn cyfeirio at y cyd-destun ‘{context}’, nad yw'r ffeil yn ei ddiffinio.",
  "spreadsheets.generate.unreadable-fact-currency":
    "Nodir y ffaith {fact} mewn {unit}; mae DIYA-GL yn darllen punnoedd sterling (GBP), cyfranddaliadau a rhifau pur.",
  "spreadsheets.generate.unreadable-fact-stated-twice":
    "Nodir {fact} ddwywaith ar gyfer yr un cyfnod gyda gwerthoedd gwahanol ({first} a {second}).",
  "spreadsheets.generate.unreadable-fact-unit-missing":
    "Mae'r ffaith {fact} yn cyfeirio at yr uned ‘{unit}’, nad yw'r ffeil yn ei diffinio.",
  "spreadsheets.generate.unreadable-format-unknown": "Mae'r ffeil yn defnyddio'r fformat ‘{format}’, nad yw DIYA-GL yn ei ddarllen.",
  "spreadsheets.generate.unreadable-format-unregistered":
    "Mae'r ffeil yn defnyddio'r fformat ‘{format}’, nad yw mewn cofrestr drawsnewid y mae DIYA-GL yn ei darllen.",
  "spreadsheets.generate.unreadable-gross-profit":
    "Ar gyfer {year}, mae elw gros o {stated} yn wahanol i'r llinellau sy'n ei wneud, sy'n rhoi {worked}.",
  "spreadsheets.generate.unreadable-instance-in-set": "Enghraifft XBRL yw ‘{name}’; un ffeil yw enghraifft.",
  "spreadsheets.generate.unreadable-instance-in-set-unnamed": "Enghraifft XBRL yw un o'r ffeiliau; un ffeil yw enghraifft.",
  "spreadsheets.generate.unreadable-languages-companies-differ": "Mae'r cyfrifon Saesneg a Chymraeg ar gyfer cwmnïau gwahanol.",
  "spreadsheets.generate.unreadable-languages-figures-differ": "Mae'r cyfrifon Saesneg a Chymraeg yn wahanol yn {fact}.",
  "spreadsheets.generate.unreadable-languages-periods-differ": "Mae'r cyfrifon Saesneg a Chymraeg ar gyfer cyfnodau gwahanol.",
  "spreadsheets.generate.unreadable-net-assets-and-capital-differ":
    "Ar gyfer {year}, mae'r asedau net ({netAssets}) yn wahanol i'r cyfalaf a'r cronfeydd wrth gefn ({capitalAndReserves}).",
  "spreadsheets.generate.unreadable-net-current-assets":
    "Ar gyfer {year}, nodir asedau cyfredol net o {stated}; mae asedau cyfredol llai credydwyr o fewn blwyddyn yn rhoi {worked}.",
  "spreadsheets.generate.unreadable-no-balance-sheet": "Nid oes gan y ffeil hon fantolen ar gyfer ei blwyddyn ei hun.",
  "spreadsheets.generate.unreadable-no-default-target":
    "Nid oes gan y set unrhyw ffeithiau ar gyfer y targed rhagosodedig; mae ei ffeithiau ar gyfer y targedau {targets}.",
  "spreadsheets.generate.unreadable-no-file": "Nid oes ffeil i'w darllen.",
  "spreadsheets.generate.unreadable-no-period": "Nid yw'r ffeil hon yn nodi cyfnod cyfrifyddu.",
  "spreadsheets.generate.unreadable-no-prior-year-balance-sheet":
    "Nid oes gan y ffeil hon fantolen ar gyfer y flwyddyn flaenorol; mae angen y ddwy flynedd oni bai bod y cwmni'n newydd.",
  "spreadsheets.generate.unreadable-not-dormant":
    "Nid yw'r ffeil hon ar gyfer cwmni segur; mae'r dudalen cyfrifon segur yn cymryd ffeil cwmni segur.",
  "spreadsheets.generate.unreadable-not-ixbrl": "Nid yw ‘{name}’ yn ddogfen Inline XBRL nac yn enghraifft XBRL.",
  "spreadsheets.generate.unreadable-not-ixbrl-unnamed": "Nid yw'r ffeil hon yn ddogfen Inline XBRL nac yn enghraifft XBRL.",
  "spreadsheets.generate.unreadable-number-format": "Nid yw'r rhif ‘{text}’ yn cyd-fynd â'r fformat ‘{format}’.",
  "spreadsheets.generate.unreadable-operating-profit":
    "Ar gyfer {year}, mae elw gweithredu o {stated} yn wahanol i'r llinellau sy'n ei wneud, sy'n rhoi {worked}.",
  "spreadsheets.generate.unreadable-other-company":
    "Mae'r ffeil hon ar gyfer cwmni {companyNumber}; y cwmni y chwiliwyd amdano yw {expectedNumber}.",
  "spreadsheets.generate.unreadable-other-period-end":
    "Mae cyfrifon y ffeil hon yn gorffen ar {end}; roedd disgwyl iddynt orffen ar {expectedEnd}.",
  "spreadsheets.generate.unreadable-other-period-start":
    "Mae cyfrifon y ffeil hon yn dechrau ar {start}; roedd disgwyl iddynt ddechrau ar {expectedStart}.",
  "spreadsheets.generate.unreadable-prefix-concept": "Mae gan y ffeil enw cysyniad ‘{text}’ nad yw ei ragddodiad wedi'i ddatgan.",
  "spreadsheets.generate.unreadable-prefix-format": "Mae gan y ffeil fformat ‘{text}’ nad yw ei ragddodiad wedi'i ddatgan.",
  "spreadsheets.generate.unreadable-prefix-measure": "Mae gan y ffeil fesur ‘{text}’ nad yw ei ragddodiad wedi'i ddatgan.",
  "spreadsheets.generate.unreadable-prefix-member": "Mae gan y ffeil aelod dimensiwn ‘{text}’ nad yw ei ragddodiad wedi'i ddatgan.",
  "spreadsheets.generate.unreadable-prior-year": "y flwyddyn flaenorol",
  "spreadsheets.generate.unreadable-profit-and-loss-one-year":
    "Mae gan y ffeil hon gyfrif elw a cholled ar gyfer un flwyddyn ond nid y llall; mae angen y ddwy flynedd oni bai bod y cwmni'n newydd.",
  "spreadsheets.generate.unreadable-profit-before-tax":
    "Ar gyfer {year}, mae elw cyn treth o {stated} yn wahanol i'r llinellau sy'n ei wneud, sy'n rhoi {worked}.",
  "spreadsheets.generate.unreadable-profit-for-year":
    "Ar gyfer {year}, mae elw am y flwyddyn o {stated} yn wahanol i'r llinellau sy'n ei wneud, sy'n rhoi {worked}.",
  "spreadsheets.generate.unreadable-regime-micro": "Cyfrifon micro-endid yw'r ffeil hon; mae'r dudalen hon yn cymryd cyfrifon cwmni bach.",
  "spreadsheets.generate.unreadable-regime-small": "Cyfrifon cwmni bach yw'r ffeil hon; mae'r dudalen hon yn cymryd cyfrifon micro-endid.",
  "spreadsheets.generate.unreadable-set-contexts-elsewhere":
    "Mae'r ffeil hon yn un rhan o set o ddogfennau: mae ei chyd-destunau mewn ffeil arall. Agorwch holl ffeiliau'r set gyda'i gilydd, neu'r zip.",
  "spreadsheets.generate.unreadable-set-fact-continues":
    "Mae'r ffeil hon yn un rhan o set o ddogfennau: mae ffaith yn parhau mewn ffeil arall. Agorwch holl ffeiliau'r set gyda'i gilydd, neu'r zip.",
  "spreadsheets.generate.unreadable-suite-date":
    "Mae'r ffeil hon yn defnyddio tacsonomeg UK GAAP {date}; y gyfres y gellir ei darllen yw un {readDate}.",
  "spreadsheets.generate.unreadable-suite-no-date":
    "Mae'r ffeil hon yn defnyddio tacsonomeg UK GAAP ac nid yw'n rhoi dyddiad ar ei chyfer; y gyfres y gellir ei darllen yw un {readDate}.",
  "spreadsheets.generate.unreadable-suite-not-read":
    "Mae'r ffeil hon yn defnyddio tacsonomeg {suite}; dim ond cyfrifon FRS 102 ac FRS 105 y gellir eu darllen.",
  "spreadsheets.generate.unreadable-suites-differ": "Mae'r ffeiliau'n enwi cyfresi tacsonomeg gwahanol ({suites}).",
  "spreadsheets.generate.unreadable-tax-tables-missing": "Nid oes gan DIYA-GL dablau treth ar gyfer y flwyddyn a ddaeth i ben ar {end}.",
  "spreadsheets.generate.unreadable-total-assets-less-current-liabilities":
    "Ar gyfer {year}, nodir cyfanswm asedau llai rhwymedigaethau cyfredol o {stated}; mae'r llinellau'n rhoi {worked}.",
  "spreadsheets.generate.unreadable-units-differ": "Mae'r ffeiliau'n diffinio'r uned ‘{id}’ yn wahanol.",
  "spreadsheets.generate.unreadable-xml-malformed": "Nid yw'r ffeil yn XML dilys.",
  "spreadsheets.generate.unreadable-zip-folder-of-several":
    "Mae'r zip yn dal mwy nag un ffeil gyfrifon yn ‘{directory}/’; mae ffolder pecyn yn dal un.",
  "spreadsheets.generate.unreadable-zip-folder-unknown":
    "Mae'r zip yn dal cyfrifon mewn ffolder nad yw DIYA-GL yn ei adnabod; agorwch y ffeil gyfrifon ar ei phen ei hun.",
  "spreadsheets.generate.unreadable-zip-no-own-accounts":
    "Mae'r zip yn dal sawl ffolder ac nid yw'r un ohonynt yn gyfrifon y cwmni ei hun; agorwch y ffeil gyfrifon ar ei phen ei hun.",
  "spreadsheets.register.month-january": "Ionawr",
  "spreadsheets.register.month-february": "Chwefror",
  "spreadsheets.register.month-march": "Mawrth",
  "spreadsheets.register.month-april": "Ebrill",
  "spreadsheets.register.month-may": "Mai",
  "spreadsheets.register.month-june": "Mehefin",
  "spreadsheets.register.month-july": "Gorffennaf",
  "spreadsheets.register.month-august": "Awst",
  "spreadsheets.register.month-september": "Medi",
  "spreadsheets.register.month-october": "Hydref",
  "spreadsheets.register.month-november": "Tachwedd",
  "spreadsheets.register.month-december": "Rhagfyr",
};
