import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from "@google/genai";
import Base64 from 'base64-js';

const API_KEY = 'AIzaSyBBedW74Jxwypz7xoJUMcLlwyQ5E9a3oVI';

// UI Elements
const form = document.getElementById('analyzer-form');
const fileInput = document.querySelector('input[name="image-upload"]');
const urlInput = document.querySelector('input[name="image-url"]');
const urlLoadButton = urlInput.nextElementSibling;
const descriptionInput = document.querySelector('input[name="description"]');
const previewContainer = document.getElementById('preview-container');
const previewImage = document.getElementById('preview-image');
const resultsSection = document.getElementById('results');
const loadingSection = document.getElementById('loading');
// Removed raw JSON output display from UI

// UI Update Functions
const showLoading = () => {
  loadingSection.classList.remove('hidden');
  resultsSection.classList.add('hidden');
};

const hideLoading = () => {
  loadingSection.classList.add('hidden');
};

const showResults = () => {
  resultsSection.classList.remove('hidden');
};

const updatePreview = (url) => {
  previewImage.src = url;
  previewContainer.classList.remove('hidden');
};

const displayResults = (data) => {
  // Update dish name
  document.getElementById('dish-name').textContent = data.dishName;

  // Update ingredients
  const ingredientsList = document.getElementById('ingredients-list');
  ingredientsList.innerHTML = data.ingredients
    .map(ingredient => `<li>${ingredient}</li>`)
    .join('');

    // Update nutrition facts
    const nutritionTable = document.getElementById('nutrition-data');
    nutritionTable.innerHTML = Object.entries(data.nutrition)
      .map(([key, value]) => `
        <tr class="hover:bg-gray-50 transition-colors">
          <th class="w-1/2 py-3 text-sm font-medium text-gray-600 capitalize">${key}</th>
          <td class="w-1/2 py-3 text-sm text-gray-700">${value}</td>
        </tr>
      `).join('');  // Update health tips
  const healthTipsList = document.getElementById('health-tips');
  healthTipsList.innerHTML = data.healthTips
    .map(tip => `<li>${tip}</li>`)
    .join('');

  showResults();
};

// Helpers
const sniffMimeFrom = (file, resp) => {
  if (file && file.type) return file.type;
  const ct = resp?.headers?.get?.('content-type') || '';
  if (ct.includes('png')) return 'image/png';
  if (ct.includes('webp')) return 'image/webp';
  if (ct.includes('gif')) return 'image/gif';
  return 'image/jpeg';
};

const maybeExtractJson = (text) => {
  // Remove code fences if present and trim
  const cleaned = text
    .replace(/^```(json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {}
  // Try to find first {...} block
  const match = cleaned.match(/\{[\s\S]*\}$/);
  if (match) {
    try { return JSON.parse(match[0]); } catch {}
  }
  return null;
};

async function streamJsonFromGemini(ai, contents, genConfig, onChunk) {
  const stream = await ai.models.generateContentStream({
    model: 'gemini-2.0-flash',
    contents,
    safetySettings: [
      { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
    ],
    ...genConfig,
  });
  let buffer = [];
  for await (let response of stream) {
    buffer.push(response.text);
    onChunk?.(buffer.join(''));
  }
  return buffer.join("");
}

// File handling
fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) {
    const url = URL.createObjectURL(file);
    updatePreview(url);
    urlInput.value = ''; // Clear URL input
  }
});

// URL handling
urlLoadButton.addEventListener('click', async () => {
  const url = urlInput.value.trim();
  if (url) {
    try {
      updatePreview(url);
      fileInput.value = ''; // Clear file input
    } catch (e) {
      alert('Failed to load image from URL');
    }
  }
});

// Form submission
form.onsubmit = async (ev) => {
  ev.preventDefault();
  
  // Validate image input
  const file = fileInput.files[0];
  const imageUrl = urlInput.value.trim();
  
  if (!file && !imageUrl) {
    alert('Please provide an image file or URL');
    return;
  }

  showLoading();

  try {
    // Get image as base64 and mime
    let imageBase64, mimeType = 'image/jpeg', resp;
    if (file) {
      const buffer = await file.arrayBuffer();
      imageBase64 = Base64.fromByteArray(new Uint8Array(buffer));
      mimeType = sniffMimeFrom(file);
    } else {
      resp = await fetch(imageUrl);
      const buffer = await resp.arrayBuffer();
      imageBase64 = Base64.fromByteArray(new Uint8Array(buffer));
      mimeType = sniffMimeFrom(null, resp);
    }

    // Prepare prompt
    const description = descriptionInput.value.trim();
    const basePrompt = `You are a nutrition analyst. Return ONLY valid minified JSON with no markdown, no commentary, no code fences, matching exactly this schema:
{
  "dishName": "string",
  "ingredients": ["string", "string"],
  "nutrition": { "calories": "string", "protein": "string", "carbs": "string", "fat": "string" },
  "healthTips": ["string", "string"]
}
Infer values from the image${description ? ` and this context: ${description}` : ''}.`;

    const contents = [{
      role: 'user',
      parts: [
        { inlineData: { mimeType, data: imageBase64 } },
        { text: basePrompt }
      ]
    }];

    const ai = new GoogleGenAI({ apiKey: API_KEY });

    // First attempt: stream with responseMimeType application/json (no UI streaming)
    const first = await streamJsonFromGemini(
      ai,
      contents,
      { responseMimeType: 'application/json', generationConfig: { temperature: 0.2 } },
      undefined
    );

    let data = maybeExtractJson(first);
    if (!data) {
      // Retry once with even stricter instruction
      const retryContents = [{
        role: 'user',
        parts: [
          { inlineData: { mimeType, data: imageBase64 } },
          { text: basePrompt + '\nReturn only JSON.' }
        ]
      }];
      const second = await streamJsonFromGemini(
        ai,
        retryContents,
        { responseMimeType: 'application/json', generationConfig: { temperature: 0 } },
        undefined
      );
      data = maybeExtractJson(second);
    }

    if (data) {
      displayResults(data);
    } else {
      alert('Failed to parse AI response as JSON after retry.');
    }
  } catch (e) {
    console.error(e);
    alert(`Error: ${e.message}`);
  } finally {
    hideLoading();
  }
};