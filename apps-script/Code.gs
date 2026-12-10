const SPREADSHEET_ID = '1wrzJayJEtA09slxUXc7pTs3FiBg9Rw4t-ukFFDsWHVA';

function doGet(request) {
  try {
    const secret = String(request.parameter.secret || '').trim();
    const configuredSecret = PropertiesService.getScriptProperties().getProperty('SYNC_SECRET') || '';
    if (configuredSecret && secret !== configuredSecret) return jsonResult(false, 'Invalid sync secret.', 403);
    const members = readSharedRoster();
    const output = ContentService.createTextOutput(JSON.stringify({ success: true, message: `Loaded ${members.length} balaks.`, members }));
    output.setMimeType(ContentService.MimeType.JSON);
    return output;
  } catch (error) {
    return jsonResult(false, error && error.message ? error.message : String(error), 500);
  }
}

function doPost(request) {
  try {
    const payload = JSON.parse(request.postData && request.postData.contents ? request.postData.contents : '{}');
    const configuredSecret = PropertiesService.getScriptProperties().getProperty('SYNC_SECRET') || '';
    if (configuredSecret && payload.secret !== configuredSecret) {
      return jsonResult(false, 'Invalid sync secret.', 403);
    }

    if (payload.action === 'rosterRead') {
      const members = readSharedRoster();
      return jsonResult(true, `Loaded ${members.length} balaks.`, 200, [], members);
    }
    if (payload.action === 'rosterUpdate' || payload.action === 'rosterRemove' || payload.action === 'rosterAdd') {
      if (payload.action === 'rosterRemove') return removeSharedRosterMember(payload.member);
      if (payload.action === 'rosterAdd') return addSharedRosterMember(payload.member);
      return updateSharedRosterMember(payload.member, payload.previousGroup);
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

function readSharedRoster() {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const groups = ['BAL 0', 'BAL 1', 'BAL 2A', 'BAL 2B', 'BAL 3'];
  const members = [];
  groups.forEach(sheetName => {
    const sheet = spreadsheet.getSheetByName(sheetName);
    if (!sheet) return;
    const data = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 40), Math.min(sheet.getMaxColumns(), 150)).getDisplayValues();
    const labels = data.map(row => String(row[0] || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const findLabel = names => labels.findIndex(label => names.includes(label));
    const firstRow = findLabel(['FIRST']);
    const middleRow = findLabel(['MIDDLE']);
    const lastRow = findLabel(['LAST']);
    const gradeRow = findLabel(['GRADE']);
    const idRow = findLabel(['BKMSID']);
    const allTimeRow = findLabel(['ALLTIMEPERCENTAGE','ALLTIMEATTENDANCEPERCENTAGE','ALLTIME']);
    const percent2026Row = labels.reduce((found, label, index) => label.includes('2026') && label.includes('PERCENT') ? index : found, -1);
    if (firstRow < 0 || lastRow < 0 || gradeRow < 0) return;
    for (let column = 1; column < data[firstRow].length; column++) {
      const name = normalizeName([data[firstRow][column], middleRow >= 0 ? data[middleRow][column] : '', data[lastRow][column]].filter(Boolean).join(' '));
      if (!name) continue;
      const externalId = idRow >= 0 ? String(data[idRow][column] || '').trim() : '';
      const grade = gradeRow >= 0 ? String(data[gradeRow][column] || '').trim() : '';
      const group = sheetName === 'BAL 0' ? 'Bal 0' : sheetName === 'BAL 1' ? 'Bal 1' : sheetName === 'BAL 2A' ? 'Bal 2A' : sheetName === 'BAL 2B' ? 'Bal 2B' : 'Bal 3';
      members.push({
        id: externalId ? `bkms-${externalId}` : `name-${name.replace(/[^a-z0-9]+/g, '-')}`,
        name: titleCaseName(name), externalId, sourceGroup: group, group, grade,
        allTimePercent: percentValue(data[allTimeRow] ? data[allTimeRow][column] : ''),
        percent2026: percentValue(data[percent2026Row] ? data[percent2026Row][column] : ''),
        sabhaOverride: false
      });
    }
  });
  return members;
}

function updateSharedRosterMember(member, previousGroup) {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const targetGroup = canonicalSabha(member && member.group);
  if (!targetGroup) return jsonResult(false, 'Invalid target Sabha.', 400);
  const sourceName = canonicalSabha(previousGroup) || findMemberSourceGroup(spreadsheet, member);
  const sourceSheet = sourceName ? spreadsheet.getSheetByName(sourceName) : null;
  const targetSheet = spreadsheet.getSheetByName(targetGroup);
  if (!targetSheet) return jsonResult(false, `Missing ${targetGroup} tab.`, 404);
  if (sourceSheet && sourceName !== targetGroup) {
    const sourceColumn = findMemberColumn(sourceSheet, member);
    if (sourceColumn) {
      const targetColumn = findBlankMemberColumn(targetSheet);
      sourceSheet.getRange(1, sourceColumn, sourceSheet.getMaxRows(), 1).copyTo(targetSheet.getRange(1, targetColumn, targetSheet.getMaxRows(), 1));
      sourceSheet.getRange(1, sourceColumn, sourceSheet.getMaxRows(), 1).clearContent();
      targetSheet.getRange(gradeRowIndex(targetSheet), targetColumn).setValue(member.grade || '');
      targetSheet.getRange(findIdRowIndex(targetSheet), targetColumn).setValue(member.externalId || '');
      return jsonResult(true, `${member.name} moved to ${targetGroup}.`, 200);
    }
  }
  const sourceTarget = sourceSheet && sourceName === targetGroup ? sourceSheet : targetSheet;
  const column = findMemberColumn(sourceTarget, member) || findBlankMemberColumn(sourceTarget);
  setRosterMemberCells(sourceTarget, column, member);
  return jsonResult(true, `${member.name} updated in ${targetGroup}.`, 200);
}

function addSharedRosterMember(member) {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const group = canonicalSabha(member && member.group);
  const sheet = group ? spreadsheet.getSheetByName(group) : null;
  if (!sheet) return jsonResult(false, 'Invalid Sabha or missing sheet tab.', 400);
  const column = findBlankMemberColumn(sheet);
  setRosterMemberCells(sheet, column, member);
  return jsonResult(true, `${member.name} added to ${group}.`, 200);
}

function removeSharedRosterMember(member) {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const group = canonicalSabha(member && member.group);
  const sheet = group ? spreadsheet.getSheetByName(group) : null;
  if (!sheet) return jsonResult(false, 'Invalid Sabha or missing sheet tab.', 400);
  const column = findMemberColumn(sheet, member);
  if (!column) return jsonResult(false, 'Member not found in the sheet.', 404);
  sheet.getRange(1, column, sheet.getMaxRows(), 1).clearContent();
  return jsonResult(true, `${member.name} removed from ${group}.`, 200);
}

function setRosterMemberCells(sheet, column, member) {
  const firstRow = findLabelRowIndex(sheet, ['FIRST']);
  const middleRow = findLabelRowIndex(sheet, ['MIDDLE']);
  const lastRow = findLabelRowIndex(sheet, ['LAST']);
  const gradeRow = findLabelRowIndex(sheet, ['GRADE']);
  const idRow = findLabelRowIndex(sheet, ['BKMSID']);
  const nameParts = String(member.name || '').trim().split(/\s+/);
  if (firstRow) sheet.getRange(firstRow, column).setValue(nameParts.shift() || '');
  if (middleRow) sheet.getRange(middleRow, column).setValue(nameParts.length > 1 ? nameParts.shift() : '');
  if (lastRow) sheet.getRange(lastRow, column).setValue(nameParts.join(' '));
  if (gradeRow) sheet.getRange(gradeRow, column).setValue(member.grade || '');
  if (idRow) sheet.getRange(idRow, column).setValue(member.externalId || '');
}

function findMemberSourceGroup(spreadsheet, member) {
  const groups = ['BAL 0', 'BAL 1', 'BAL 2A', 'BAL 2B', 'BAL 3'];
  for (const group of groups) {
    const sheet = spreadsheet.getSheetByName(group);
    if (sheet && findMemberColumn(sheet, member)) return group;
  }
  return '';
}

function findBlankMemberColumn(sheet) {
  const idRow = findIdRowIndex(sheet);
  if (!idRow) return 2;
  const lastColumn = Math.min(sheet.getMaxColumns(), 150);
  for (let column = 2; column <= lastColumn; column++) {
    if (!String(sheet.getRange(idRow, column).getDisplayValue() || '').trim()) return column;
  }
  return lastColumn + 1;
}

function findIdRowIndex(sheet) { return findLabelRowIndex(sheet, ['BKMSID']); }
function gradeRowIndex(sheet) { return findLabelRowIndex(sheet, ['GRADE']) || 6; }
function findLabelRowIndex(sheet, labels) {
  const values = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 40), 1).getDisplayValues();
  for (let row = 0; row < values.length; row++) {
    const label = String(values[row][0] || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (labels.includes(label)) return row + 1;
  }
  return 0;
}

function canonicalSabha(value) {
  const text = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (text === 'BAL0' || text === '0') return 'BAL 0';
  if (text === 'BAL1' || text === '1') return 'BAL 1';
  if (text === 'BAL2A' || text === '2A') return 'BAL 2A';
  if (text === 'BAL2B' || text === '2B') return 'BAL 2B';
  if (text === 'BAL3' || text === '3') return 'BAL 3';
  return '';
}

function percentValue(value) {
  const number = Number(String(value || '').replace('%', '').trim());
  return Number.isFinite(number) && String(value || '').trim() ? number : null;
}

function titleCaseName(value) {
  return String(value || '').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toUpperCase());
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

function jsonResult(success, message, code, missing, members) {
  const output = ContentService.createTextOutput(JSON.stringify({ success: success, message: message, missing: missing || [], members: members || [] }));
  output.setMimeType(ContentService.MimeType.JSON);
  return output;
}
