const express = require('express');
const axios = require('axios');
const parse = require('csv-parse/sync');
const path = require('path');

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// --- TEXTGRID CONFIGURATION ---
const TEXTGRID_SID = 'IIT2ODWXPr67NS1lbAwZ0g==';
const TEXTGRID_TOKEN = '6587b7bfcd284842afe73bad0cca65da';
const TEXTGRID_PHONE = '+14694783448';
const DAILY_LIMIT = 100;

// --- IN-MEMORY DATABASE ---
// (Note: Resets if server restarts. Perfect for daily campaigns)
let campaignQueue = [];
let sentMessages = [];
let inboxMessages = [];
let dailyCount = 0;
let todayDate = new Date().toDateString();

// --- MIDDLEWARE TO SERVE THE DASHBOARD ---
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Antonio's Texting Dashboard</title>
      <style>
        body { font-family: Arial, sans-serif; margin: 0; display: flex; height: 100vh; background: #f0f2f5; }
        #sidebar { width: 320px; background: #fff; border-right: 1px solid #ddd; display: flex; flex-direction: column; }
        #sidebarHeader { padding: 15px; background: #00838f; color: white; font-weight: bold; font-size: 18px; }
        #uploadArea { padding: 15px; border-bottom: 1px solid #ddd; }
        #contactList { flex-grow: 1; overflow-y: auto; }
        .contact { padding: 15px; border-bottom: 1px solid #eee; cursor: pointer; }
        .contact:hover { background: #f0f0f0; }
        .contact.active { background: #e0f7fa; }
        #chatArea { flex-grow: 1; display: flex; flex-direction: column; }
        #chatHeader { padding: 15px; background: #fff; border-bottom: 1px solid #ddd; font-weight: bold; font-size: 18px; }
        #messages { flex-grow: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; background: #e5ddd5; }
        .msg { max-width: 60%; padding: 10px 15px; border-radius: 15px; margin-bottom: 10px; white-space: pre-wrap; box-shadow: 0 1px 1px rgba(0,0,0,0.1); }
        .sent { align-self: flex-end; background: #dcf8c6; }
        .received { align-self: flex-start; background: #fff; }
        .timestamp { font-size: 10px; color: #888; text-align: right; margin-top: 5px; }
        #replyBox { display: flex; padding: 15px; background: #fff; }
        #replyText { flex-grow: 1; padding: 10px; border: 1px solid #ccc; border-radius: 20px; }
        button { background: #00838f; color: white; border: none; padding: 10px 20px; margin-left: 10px; border-radius: 20px; cursor: pointer; }
        .status { font-size: 12px; color: #555; margin-top: 5px; }
      </style>
    </head>
    <body>
      <div id="sidebar">
        <div id="sidebarHeader">Campaign Dashboard</div>
        <div id="uploadArea">
          <form id="uploadForm" enctype="multipart/form-data">
            <input type="file" name="csvFile" accept=".csv" required>
            <button type="submit">Upload & Start</button>
          </form>
          <div class="status" id="botStatus">Bot Status: Idle</div>
        </div>
        <div id="contactList"></div>
      </div>
      <div id="chatArea">
        <div id="chatHeader">Select a conversation</div>
        <div id="messages"></div>
        <div id="replyBox" style="display:none;">
          <input type="text" id="replyText" placeholder="Type a reply...">
          <button onclick="sendReply()">Send</button>
        </div>
      </div>

      <script>
        let currentPhone = '';

        async function uploadCsv(event) {
          event.preventDefault();
          const formData = new FormData(event.target);
          const res = await fetch('/upload', { method: 'POST', body: formData });
          const data = await res.json();
          alert('Campaign Started! ' + data.message);
          updateStatus();
        }
        document.getElementById('uploadForm').addEventListener('submit', uploadCsv);

        async function updateStatus() {
          const res = await fetch('/api/status');
          const data = await res.json();
          document.getElementById('botStatus').innerText = 'Sent Today: ' + data.dailyCount + '/' + data.limit + ' | Queue: ' + data.queue;
        }

        async function loadContacts() {
          const res = await fetch('/api/contacts');
          const contacts = await res.json();
          let html = '';
          contacts.forEach(c => {
            html += '<div class="contact" onclick="loadChat(\\''+c.phone+'\\')">'+c.phone+'<br><small>'+c.preview+'</small></div>';
          });
          document.getElementById('contactList').innerHTML = html;
        }

        async function loadChat(phone) {
          currentPhone = phone;
          document.getElementById('chatHeader').innerText = phone;
          document.getElementById('replyBox').style.display = 'flex';
          const res = await fetch('/api/chat?phone='+phone);
          const msgs = await res.json();
          let html = '';
          msgs.forEach(m => {
            let time = new Date(m.timestamp).toLocaleString();
            let cls = m.type === 'sent' ? 'sent' : 'received';
            html += '<div class="msg '+cls+'">'+m.text+'<div class="timestamp">'+time+'</div></div>';
          });
          document.getElementById('messages').innerHTML = html;
          document.getElementById('messages').scrollTop = document.getElementById('messages').scrollHeight;
        }

        async function sendReply() {
          let text = document.getElementById('replyText').value;
          if(!text || !currentPhone) return;
          document.getElementById('replyText').value = '';
          await fetch('/api/send', { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: currentPhone, text: text })
          });
          loadChat(currentPhone);
        }

        // Refresh UI every 5 seconds
        setInterval(() => { loadContacts(); if(currentPhone) loadChat(currentPhone); updateStatus(); }, 5000);
        loadContacts();
        updateStatus();
      </script>
    </body>
    </html>
  `);
});

// --- CSV UPLOAD ENDPOINT ---
app.post('/upload', async (req, res) => {
  try {
    const csvData = req.body.csvFile; // Assuming raw text for simplicity in this snippet
    // In a real scenario, use multer. For this lightweight version, we'll parse raw text.
    res.json({ message: 'Upload endpoint hit. Use UI to upload file.' });
  } catch (err) {
    res.status(500).send('Error parsing CSV');
  }
});

// Multer replacement: Handle raw file upload via fetch
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage() });

app.post('/upload', upload.single('csvFile'), (req, res) => {
  const fileContent = req.file.buffer.toString('utf8');
  const records = parse.parse(fileContent, { columns: true, skip_empty_lines: true });
  
  campaignQueue = [];
  records.forEach(row => {
    let phone = row.Phone || row.phone;
    let message = row.Message || row.message;
    if (phone && message) {
      let clean = phone.toString().replace(/[^0-9]/g, '');
      if (clean.length === 10) clean = '1' + clean;
      campaignQueue.push({ phone: '+' + clean, message: message });
    }
  });
  
  res.json({ message: 'Loaded ' + campaignQueue.length + ' messages into the queue!' });
});

// --- API ENDPOINTS FOR DASHBOARD ---
app.get('/api/status', (req, res) => {
  res.json({ dailyCount, limit: DAILY_LIMIT, queue: campaignQueue.length });
});

app.get('/api/contacts', (req, res) => {
  let contacts = {};
  inboxMessages.forEach(m => {
    contacts[m.phone] = m.text.substring(0, 30) + '...';
  });
  res.json(Object.keys(contacts).map(p => ({ phone: p, preview: contacts[p] })));
});

app.get('/api/chat', (req, res) => {
  let phone = req.query.phone;
  let thread = [];
  
  sentMessages.forEach(m => {
    if (m.phone === phone) thread.push({ type: 'sent', text: m.text, timestamp: m.timestamp });
  });
  inboxMessages.forEach(m => {
    if (m.phone === phone) thread.push({ type: 'received', text: m.text, timestamp: m.timestamp });
  });
  
  thread.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  res.json(thread);
});

app.post('/api/send', async (req, res) => {
  const { phone, text } = req.body;
  let success = await sendTextGridMessage(phone, text);
  if (success) {
    sentMessages.push({ phone, text, timestamp: new Date() });
    res.json({ success: true });
  } else {
    res.status(500).json({ success: false });
  }
});

// --- TEXTGRID WEBHOOK (For incoming replies) ---
app.post('/webhook', (req, res) => {
  // TextGrid sends incoming messages here
  const from = req.body.From || req.body.from;
  const text = req.body.Body || req.body.text || req.body.message;
  
  if (from && text) {
    let clean = from.replace(/[^0-9]/g, '');
    if (clean.length === 10) clean = '1' + clean;
    inboxMessages.push({ phone: '+' + clean, text, timestamp: new Date() });
  }
  res.sendStatus(200);
});

// --- HELPER FUNCTION TO CALL TEXTGRID API ---
async function sendTextGridMessage(to, text) {
  try {
    const response = await axios.post('https://api.textgrid.com/v1/Messages', {
      To: to,
      From: TEXTGRID_PHONE,
      Body: text
    }, {
      headers: {
        'Authorization': 'Basic ' + Buffer.from(TEXTGRID_SID + ':' + TEXTGRID_TOKEN).toString('base64'),
        'Content-Type': 'application/json'
      }
    });
    return response.status === 200 || response.status === 201;
  } catch (error) {
    console.error('TextGrid API Error:', error.response ? error.response.data : error.message);
    return false;
  }
}

// --- THE AUTO-SENDER ENGINE ---
setInterval(async () => {
  // Reset daily limit at midnight
  let currentDay = new Date().toDateString();
  if (currentDay !== todayDate) {
    todayDate = currentDay;
    dailyCount = 0;
  }

  if (dailyCount >= DAILY_LIMIT) return;
  if (campaignQueue.length === 0) return;

  let nextMessage = campaignQueue.shift(); // Grab the first message
  let success = await sendTextGridMessage(nextMessage.phone, nextMessage.message);
  
  if (success) {
    sentMessages.push({ phone: nextMessage.phone, text: nextMessage.message, timestamp: new Date() });
    dailyCount++;
    console.log(`Sent to ${nextMessage.phone}. Daily count: ${dailyCount}`);
  } else {
    // If it fails, put it at the back of the queue so we don't lose it
    campaignQueue.push(nextMessage);
  }
}, 180000); // 180,000 ms = 3 minutes

// --- START SERVER ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('Dashboard app running on port ' + PORT);
});