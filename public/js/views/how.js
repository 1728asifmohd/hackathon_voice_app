// "How it works": the pipeline, what runs where, every fallback, and this device's live status.
import { h, T } from '../ui.js';
import { browserSttAvailable } from '../stt.js';
import { THRESHOLD } from '../nlp.js';

const DEVICE = () => T('फ़ोन पर', 'On the phone');
const API = () => T('API', 'API');

export async function how(root, { config }) {
  const hindiVoice = (globalThis.speechSynthesis?.getVoices() || []).some(v => /^hi([-_]|$)/i.test(v.lang));
  const status = [
    [T('सर्वर से लिखाई (Sarvam)', 'Server speech (Sarvam)'), config.serverStt],
    [T('ब्राउज़र से लिखाई', 'Browser speech'), browserSttAvailable],
    [T('फ़ोन की हिंदी आवाज़', 'Hindi voice on this phone'), hindiVoice],
    [T('सर्वर की हिंदी आवाज़', 'Server Hindi voice'), config.serverStt],
    [T('इंटरनेट', 'Internet'), navigator.onLine],
  ];
  // [step, where it runs, what it does, fallback]
  const steps = [
    [T('1. सहमति', '1. Consent'), DEVICE(),
      T('बोलने वाले को बताया जाता है कि बयान रिकॉर्ड हो रहा है। वह "हाँ" बोलकर या बटन से राज़ी होता है।', 'The speaker hears that the statement is being recorded, and agrees by saying "haan" or with a button.'),
      T('आवाज़ न समझे तो बटन। सहमति का तरीका रिकॉर्ड में लिखा जाता है।', 'If the answer is not understood: buttons. How consent was given is logged.')],
    [T('2. रिकॉर्डिंग', '2. Recording'), DEVICE(),
      T('असली आवाज़ (16 kHz WAV) हर 5 सेकंड में फ़ोन में सहेजी जाती है, ताकि टैब बंद होने पर भी न खोए। शोर और चुप्पी पर नज़र रहती है।', 'Raw audio (16 kHz WAV) is saved on the phone every 5 seconds, so a closed tab loses nothing. Noise and silence are watched live.'),
      T('टैब बंद हुआ तो अगली बार आवाज़ वापस जोड़ी जाती है।', 'After a crash or closed tab, the audio is rebuilt from the saved pieces.')],
    [T('3. लिखाई', '3. Transcription'), API(),
      T('हर टुकड़ा दो बार अलग सेटिंग से लिखा जाता है। जहाँ दोनों में फ़र्क़ हो, वह शब्द शक वाला माना जाता है।', 'Each piece is transcribed twice with different settings. Where the two disagree, the word is marked unsure.'),
      T('सर्वर दो बार फेल → ब्राउज़र से लिखाई → सिर्फ़ आवाज़। आवाज़ कभी नहीं खोती।', 'Server fails twice → browser speech → audio only. Audio is never lost.')],
    [T('4. शक और तथ्य', '4. Doubt and facts'), DEVICE(),
      T(`${THRESHOLD * 100}% से कम भरोसे वाले शब्द पीले होते हैं। नाम, तारीख, समय, रकम, फ़ोन और गाड़ी नंबर हमेशा पक्के किए जाते हैं। बोली (भोजपुरी, मैथिली, अवधी) शब्दों से पहचानी जाती है।`, `Words under ${THRESHOLD * 100}% confidence turn yellow. Names, dates, times, amounts, phone and vehicle numbers are always confirmed. The dialect (Bhojpuri, Maithili, Awadhi) is detected from its words.`),
      T('यह सब फ़ोन पर चलता है, इंटरनेट के बिना भी।', 'All of this runs on the phone, offline too.')],
    [T('5. बोलने वाले का सुधार', '5. Spoken corrections'), DEVICE(),
      T('"नहीं, हम बारह तारीख कहनी" जैसी बात पर सिर्फ़ वही तथ्य बदलता है। पुराना शब्द रिकॉर्ड में रहता है।', 'When the speaker says "no, I said the 12th", only that fact changes. The old words stay in the log.'),
      T('किस बात का सुधार है, साफ़ न हो तो अधिकारी से पूछा जाता है।', 'If it is unclear what is being corrected, the officer is asked.')],
    [T('6. अनुवाद', '6. Translation'), API(),
      T('बोले गए शब्द जैसे के तैसे रहते हैं। उनके साथ मानक हिंदी और अंग्रेज़ी।', 'The spoken words stay exactly as spoken, with standard Hindi and English beside them.'),
      T('भोजपुरी और अवधी का मॉडल नहीं → शब्द-दर-शब्द ड्राफ़्ट, "ड्राफ़्ट" लिखा हुआ।', 'No Bhojpuri or Awadhi model → a word-by-word draft, labelled as a draft.')],
    [T('7. जाँच', '7. Review'), DEVICE(),
      T('हर शक वाला शब्द, तथ्य और साफ़ न सुना हिस्सा जाँचे बिना आगे नहीं बढ़ सकते। हर निशान पर "क्यों चिह्नित?" दिखता है।', 'Nothing moves on until every unsure word, fact and unclear stretch is checked. Each flag shows "Why flagged?".'),
      T('जो सुनाई न दे, उसे "[साफ़ नहीं]" ही रखा जा सकता है, अनुमान नहीं।', 'What cannot be heard can stay marked "[unclear]". Nothing is guessed.')],
    [T('8. पढ़कर सुनाना', '8. Read-back'), `${DEVICE()} + ${API()}`,
      T('हर वाक्य और हर तथ्य सुनाया जाता है। बोलने वाला "हाँ" या "नहीं" बोलता है। "नहीं" पर सिर्फ़ वह वाक्य दोबारा होता है।', 'Every sentence and fact is read aloud. The speaker says "haan" or "nahi". "Nahi" redoes only that sentence.'),
      T('फ़ोन में हिंदी आवाज़ नहीं → सर्वर की आवाज़ → अधिकारी पढ़कर सुनाए। आवाज़ न समझे → बटन।', 'No Hindi voice on the phone → server voice → the officer reads it aloud. Answer not understood → buttons.')],
    [T('9. हस्ताक्षर और PDF', '9. Sign and PDF'), DEVICE(),
      T('हर वाक्य पक्का होने तक हस्ताक्षर बंद। पुलिस को दिए गवाह के बयान पर सिर्फ़ अधिकारी (BNSS धारा 181)। PDF में असली शब्द, हिंदी, हस्ताक्षर, हर बदलाव और आवाज़ का SHA-256।', 'Signing stays locked until every line is confirmed. Witness statements to police: officer only (BNSS s.181). The PDF holds the spoken words, Hindi, signatures, every edit, and SHA-256 hashes of the audio and record.'),
      T('PDF न बने → प्रिंट से खोजने लायक PDF।', 'If the PDF fails → print to a searchable PDF.')],
  ];
  root.innerHTML = String(h`<div class="how"><header class="top"><h1>${T('यह कैसे काम करता है', 'How it works')}</h1>
    <p class="hint">${T('API सिर्फ़ आवाज़ से शब्द, अनुवाद और हिंदी आवाज़ देती है। शक पहचानना, तथ्य, सुधार, जाँच, पढ़कर सुनाना और हस्ताक्षर के नियम इसी ऐप में बने हैं।', 'The APIs only turn audio into words, translate, and speak Hindi. Doubt detection, facts, corrections, review, read-back and signing rules are built into this app.')}</p></header>
    <section class="card"><h2>${T('इस डिवाइस पर अभी', 'On this device now')}</h2><ul class="status">${status.map(([n, ok]) => h`<li class="${ok ? 'on' : 'off'}"><span aria-hidden="true">${ok ? '●' : '○'}</span> ${n}: <b>${ok ? T('हाँ', 'yes') : T('नहीं', 'no')}</b></li>`)}</ul></section>
    <ol class="steps">${steps.map(([t, where, what, fb]) => h`<li class="card"><div class="sthead"><h2>${t}</h2><span class="where">${where}</span></div><p>${what}</p><p class="fb"><b>${T('अगर फेल हो', 'If it fails')}:</b> ${fb}</p></li>`)}</ol>
    <a class="btn" href="#/home">${T('होम', 'Home')}</a></div>`);
}
