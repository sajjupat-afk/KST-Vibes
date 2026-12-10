const SPREADSHEET_ID = '1wrzJayJEtA09slxUXc7pTs3FiBg9Rw4t-ukFFDsWHVA';

function doPost(request) {
  try {
    const payload = JSON.parse(request.postData && request.postData.contents ? request.postData.contents : '{}');
    const configuredSecret = PropertiesService.getScriptProperties().getProperty('SYNC_SECRET') || '';
    if (configuredSecret && payload.secret !== configuredSecret) {
      return jsonResult(false, 'Invalid sync secret.', 403);
    }

    const date = String(payload.date || '').trim();
    const entries = Array.isArray(payload.entries) ? payload.entries : [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !entries.length) {
      return jsonResult(false, 'A valid date and attendance entries are required.', 400);
    }

    const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
    let updated = 0;
    const missing = [];

    for (const entry of entries) {
      const sabha = String(entry.group || '').trim().toUpperCase();
      const sheetName = sabha === 'BAL 0' ? 'BAL 0' : sabha === 'BAL 1' ? 'BAL 1' : sabha === 'BAL 2A' ? 'BAL 2A' : sabha === 'BAL 2B' ? 'BAL 2B' : sabha === 'BAL 3' ? 'BAL 3' : '';
      if (!sheetName) {
        missing.push(`${entry.name || 'Unknown'}: unrecognized Sabha`);
        continue;
      }

      const sheet = spreadsheet.getSheetByName(sheetName);
      if (!sheet) {
        missing.push(`${entry.name || 'Unknown'}: missing ${sheetName} tab`);
        continue;
      }

      const dateRow = findDateRow(sheet, date);
      if (!dateRow) {
        missing.push(`${entry.name || 'Unknown'}: date ${date} row not found`);
        continue;
      }

      const column = findMemberColumn(sheet, entry);
      if (!column) {
        missing.push(`${entry.name || 'Unknown'}: member not found in ${sheetName}`);
        continue;
      }

      const status = entry.status === 'present' ? 'Present' : entry.status === 'absent' ? 'Absent' : entry.status === 'excused' ? 'Excused' : '';
      if (!status) {
        missing.push(`${entry.name || 'Unknown'}: invalid status`);
        continue;
      }

      sheet.getRange(dateRow, column).setValue(status);
      updated += 1;
    }

    return jsonResult(true, `Updated ${updated} attendance cells.`, 200, missing);
  } catch (error) {
    return jsonResult(false, error && error.message ? error.message : String(error), 500);
  }
}

function findDateRow(sheet, isoDate) {
  const parts = isoDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const expected = [
    `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`,
    `${month}/${day}`,
    `${month}/${day}/${year}`,
    `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}/${year}`,
    isoDate
  ];
  const values = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 500), 1).getDisplayValues();
  for (let index = 0; index < values.length; index += 1) {
    const value = String(values[index][0] || '').trim();
    if (expected.includes(value)) return index + 1;
  }
  return 0;
}

function findMemberColumn(sheet, entry) {
  const externalId = String(entry.externalId || '').trim();
  if (externalId) {
    const idValues = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 40), Math.min(sheet.getMaxColumns(), 150)).getDisplayValues();
    for (let row = 0; row < idValues.length; row += 1) {
      if (String(idValues[row][0] || '').trim().toUpperCase() !== 'BKMS ID') continue;
      for (let column = 1; column < idValues[row].length; column += 1) {
        if (String(idValues[row][column] || '').trim() === externalId) return column + 1;
      }
    }
  }

  const name = normalizeName(entry.name);
  if (!name) return 0;
  const maxColumns = Math.min(sheet.getMaxColumns(), 150);
  const data = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 40), maxColumns).getDisplayValues();
  let firstRow = -1;
  let middleRow = -1;
  let lastRow = -1;
  for (let row = 0; row < data.length; row += 1) {
    const label = String(data[row][0] || '').trim().toUpperCase();
    if (label === 'FIRST') firstRow = row;
    if (label === 'MIDDLE') middleRow = row;
    if (label === 'LAST') lastRow = row;
  }
  if (firstRow < 0 || lastRow < 0) return 0;

  for (let column = 1; column < maxColumns; column += 1) {
    const first = String(data[firstRow][column] || '').trim();
    const middle = middleRow >= 0 ? String(data[middleRow][column] || '').trim() : '';
    const last = String(data[lastRow][column] || '').trim();
    const fullName = normalizeName([first, middle, last].filter(Boolean).join(' '));
    if (fullName === name) return column + 1;
  }
  return 0;
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function jsonResult(success, message, code, missing) {
  const output = ContentService.createTextOutput(JSON.stringify({ success: success, message: message, missing: missing || [] }));
  output.setMimeType(ContentService.MimeType.JSON);
  return output;
}
