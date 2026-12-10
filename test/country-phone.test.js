const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeEthiopianPhone } = require('../api-modules/ethiopian-phone');

function loadCountryPhone() {
    const select = {
        options: [],
        replaceChildren() {
            this.options = [];
        },
        appendChild(option) {
            this.options.push(option);
        }
    };
    const sandbox = {
        window: {},
        document: { createElement: () => ({}) },
        Intl,
        String,
        Array
    };
    const source = fs.readFileSync(path.join(__dirname, '../public/js/country-phone.js'), 'utf8');
    vm.runInNewContext(source, sandbox);
    return { api: sandbox.window.CountryPhone, select };
}

test('country phone selector defaults to Ethiopia and provides country calling codes', () => {
    const { api, select } = loadCountryPhone();
    api.populateSelect(select, 'ET');
    assert.ok(select.options.length >= 240);
    assert.ok(select.options.some(option => option.value === 'US'));
    assert.match(select.options.find(option => option.value === 'ET').textContent, /Ethiopia \(\+251\)/);

    api.populateSelect(select, 'ET', true);

    assert.equal(select.options.length, 1);
    assert.equal(select.options[0].value, 'ET');
    assert.equal(api.flag('ET'), '🇪🇹');
    assert.equal(api.flagImageUrl('ET'), 'https://flagcdn.com/w40/et.png');
    assert.equal(api.compose({ value: 'ET' }, { value: '0912345678' }), '+251912345678');
    assert.equal(api.compose({ value: 'ET' }, { value: '+2510900000000' }, true), '+251900000000');
    assert.equal(api.compose({ value: 'ET' }, { value: '+12025550100' }, true), '');
    assert.equal(api.compose({ value: 'GB' }, { value: '020 7946 0123' }), '+442079460123');
    const parsedPhone = api.parse('+442079460123');
    assert.equal(parsedPhone.countryIso, 'GB');
    assert.equal(parsedPhone.nationalNumber, '2079460123');
});

test('Ethiopian account phone numbers normalize local and international input consistently', () => {
    assert.equal(normalizeEthiopianPhone('0912 345 678'), '+251912345678');
    assert.equal(normalizeEthiopianPhone('+251 912-345-678'), '+251912345678');
    assert.equal(normalizeEthiopianPhone('912345678'), '+251912345678');
    assert.equal(normalizeEthiopianPhone('+1 202 555 0100'), null);
    assert.equal(normalizeEthiopianPhone('91234567'), null);
});
