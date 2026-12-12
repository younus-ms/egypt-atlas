# أطلس مصر / Egypt Atlas

![screenshot](docs/screenshot.png)

---

## العربية

### ما هو المشروع

أطلس تفاعلي لمحافظات مصر مبني من مصادر بيانات عامة. خريطة الـ 27 محافظة بحدود حقيقية من geoBoundaries، فوقها شبكة سداسية بتتلوّن بمتغير تختاره، وطبقات للمدن والمطارات والموانئ ومحطات الكهرباء والمواقع القديمة.

الصورة اللي فوق من التشغيل الفعلي للملف الواحد `dist/egypt-atlas.html` في Chrome: تلوين بالسكان 2023، وقائمة ترتيب المحافظات.

### اللي بيعمل

- خريطة 27 محافظة بحدود فعلية، تكبير وتحريك ومقياس رسم.
- شبكة سداسية بتتلوّن بـ 11 متغير: سكان 1996 و2006 و2017 و2023، كثافة، مساحة، نمو، نسبة، كهرباء، مواقع، مطارات، مدن.
- شريط زمني لتبديل سنة السكان بضغطة.
- طبقات: النيل والأنهار والبحيرات، 42 مدينة، 41 مطار، 25 ميناء، 62 محطة كهرباء، 1237 موقع قديم.
- لوحة تفاصيل لكل محافظة (بطاقات، رسم تطور السكان، مقارنة مساحات، المصادر)، ولوحة لكل نقطة مع رابط Pleiades.
- ترتيب المحافظات بالنقر، وبحث عربي وإنجليزي بيتقبل الهمزات والتاء المربوطة.
- جدول بيانات كامل قابل للترتيب مع صف إجماليات، وتصدير CSV و JSON بـ UTF-8 و BOM.
- عربي وإنجليزي مع لغة افتراضية واتجاه RTL/LTR، وتصميم موبايل.
- نافذة «المصادر والتحقق» جوه التطبيق: تسعة مصادر بروابطها وتراخيصها، وتسع ملاحظات فجوات.

### التشغيل

```bash
# بدون تثبيت: افتح الملف الجاهز
dist/egypt-atlas.html

# نسخة تطوير
node scripts/serve.mjs          # ثم http://localhost:5173/
# ملاحظة: الخادم ده بيخدم جذر المستودع، والصفحة في src/ فمحتاجة البناء أو خدمة مجلد src

# إعادة البناء (Node 18+ وإنترنت مرة واحدة)
npm run all                     # fetch ثم build ثم verify ثم bundle
```

مافيش حزم خارجية.

### اللي اتجرّب واللي ما اتجرّبش

اتجرّب هنا في 12 ديسمبر 2026 على Node 22.24 لينكس:

- `npm run verify`: 14 فحص من 14 ناجح على الأرقام والمصادر.
- `node scripts/bundle.mjs` أنتج `dist/egypt-atlas.html` (670 كيلوبايت، ملف واحد)، وفتحته في Chrome headless وصوّرته. الصورة فوق من التشغيل الفعلي.
- الأرقام متطابقة مع المنشور: إجمالي تعداد 2017 هو 94,798,827، وتقدير 2023 هو 105,174,090، ومجموع المساحات 1,008,457 كم².

ما اتجرّبش وما لازم يتقال في أي عرض (مذكور جوه التطبيق نفسه):

- مافيش بيانات ناتج محلي أو إنتاج صناعي أو استهلاك كهرباء لكل محافظة، فالطبقات دي غايبة وما اتقدّرش.
- رقم 2023 تقديري (1 يوليو 2023) ومش تعداد.
- مساحتين لكل محافظة: المنشورة للكثافة، والمقيسة من شكل الحدود للرسم. الفرق بيعدي 15% في الأقصر والجيزة وأسيوط والمنوفية والدقهلية.
- جنوب سيناء: تعداد 2017 أقل من 2006 في المصدر نفسه، ما اتصحّحش، اتوضّح بس.
- محطات الكهرباء من WRI تغطية جزئية (62 محطة، 34,183.5 ميجاوات).
- Pleiades معجم للعالم اليوناني والروماني، مش حصر كامل للآثار المصرية.
- الموانئ: 41 مدخل في UN/LOCODE، 25 بإحداثيات صالحة.
- المساحات والسكان منقولان عبر مصادر ثانوية، مافيش تحقق ميداني من أي رقم.

### الملفات الجاهزة على Drive

https://drive.google.com/drive/folders/1KjbyrGwvui5SNZ3DXNV3TazSYtf9Cv8c

- `egypt-atlas.zip` نسخة كاملة

---

## English

### What this is

An interactive atlas of Egypt's governorates built from public data sources. A map of all 27 governorates with real boundaries from geoBoundaries, a hexagon grid coloured by a variable you pick, and layers for cities, airports, ports, power plants and ancient sites.

The image above is a real run of the single-file build `dist/egypt-atlas.html` in Chrome: coloured by 2023 population, with the governorate ranking panel.

### What works

- A 27-governorate map with real boundaries, zoom, pan and a scale bar.
- A hexagon grid coloured by 11 variables: population 1996, 2006, 2017 and 2023, density, area, growth, share, power, sites, airports, cities.
- A time slider that switches the population year in one click.
- Layers: the Nile, rivers and lakes, 42 cities, 41 airports, 25 ports, 62 power plants, 1,237 ancient sites.
- A detail panel per governorate (cards, population trend chart, area comparison, sources) and a panel per point with a Pleiades link.
- Ranking by clicking, and Arabic or English search that tolerates hamza and taa marbuta forms.
- A full sortable data table with a totals row, and CSV and JSON export in UTF-8 with a BOM.
- Arabic and English with a default language and RTL/LTR, and a mobile layout.
- An in-app sources and verification panel: nine sources with links and licences, and nine gap notes.

### How to run

```bash
# no install: open the ready build
dist/egypt-atlas.html

# development copy
node scripts/serve.mjs          # then http://localhost:5173/
# note: that server serves the repository root while the page lives in src/, so use the build or serve src/

# rebuild (Node 18+ and internet once)
npm run all                     # fetch, build, verify, bundle
```

No external packages.

### What was tested and what was not

Tested here on December 12, 2026, on Node 22.24 on Linux:

- `npm run verify`: 14 of 14 checks passed on the figures and sources.
- `node scripts/bundle.mjs` produced `dist/egypt-atlas.html` (670 KB, one file), which I opened in headless Chrome and captured. The image above is that run.
- The totals match the published figures: 2017 census total 94,798,827, 2023 estimate 105,174,090, total area 1,008,457 km².

Not tested, and stated inside the app too:

- There is no per-governorate GDP, industrial output or electricity consumption data, so those layers are absent and were not estimated.
- The 2023 figure is an estimate (July 1, 2023), not a census.
- Two areas per governorate: the published one for density and the one measured from the boundary shape for drawing. They differ by more than 15% in Luxor, Giza, Asyut, Menoufia and Dakahlia.
- South Sinai: the 2017 census is lower than 2006 in the same source. It was not corrected, only explained.
- Power plants from WRI are partial coverage (62 plants, 34,183.5 MW).
- Pleiades is a gazetteer of the Greek and Roman world, not a complete record of Egyptian antiquities.
- Ports: 41 UN/LOCODE entries, 25 with usable coordinates.
- Areas and populations come through secondary sources, and no figure was verified in the field.

### Files on Drive

https://drive.google.com/drive/folders/1KjbyrGwvui5SNZ3DXNV3TazSYtf9Cv8c

- `egypt-atlas.zip`: the full build
