// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/generate-package-welsh.js
//
// The Welsh of each sentence that generate-package.js makes from a code, by the sentence's id. A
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
  "spreadsheets.generate.difference-officers-left-out": "Mae'r llyfr yn gadael {count} o swyddogion allan: {officers}.",
  "spreadsheets.generate.difference-period":
    "Mae'r cyfnod yn rhedeg o {start} i {end}, nad yw'n ddeuddeg mis cyfan. Mae ffeil y llyfr ar gael; nid yw'r pecyn taenlenni ar gael.",
  "spreadsheets.generate.difference-periods-between":
    "Mae'r llyfr yn gorffen ar {end}, ar ôl diwedd cyfnod nesaf y gofrestr, {nextEnd}. Nid yw'r cyfnodau rhyngddynt ar y gofrestr, felly teipiwch y balansau agoriadol.",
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
