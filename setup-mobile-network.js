const os = require('os');

console.log('📱 Mobile Network Setup\n');
console.log('='.repeat(60));

// Get all network interfaces
const interfaces = os.networkInterfaces();
const addresses = [];

// Find all IPv4 addresses
for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
        // Skip internal (loopback) and non-IPv4 addresses
        if (iface.family === 'IPv4' && !iface.internal) {
            addresses.push({
                name: name,
                address: iface.address,
                netmask: iface.netmask,
                mac: iface.mac
            });
        }
    }
}

console.log('\n📡 Available Network Interfaces:\n');

if (addresses.length === 0) {
    console.log('❌ No external network interfaces found!');
    console.log('   Make sure you are connected to WiFi or Ethernet.\n');
} else {
    addresses.forEach((addr, index) => {
        console.log(`${index + 1}. ${addr.name}`);
        console.log(`   IP Address: ${addr.address}`);
        console.log(`   Netmask:    ${addr.netmask}`);
        console.log(`   MAC:        ${addr.mac}`);
        console.log('');
    });
    
    console.log('='.repeat(60));
    console.log('\n📱 TO ACCESS FROM MOBILE DEVICE:\n');
    
    addresses.forEach((addr) => {
        console.log(`   http://${addr.address}:3000`);
    });
    
    console.log('\n📋 SETUP INSTRUCTIONS:\n');
    console.log('1. Make sure your mobile device is on the SAME WiFi network');
    console.log('2. Start your server: node server.js');
    console.log('3. Open browser on mobile and enter one of the URLs above');
    console.log('4. If firewall blocks access, allow Node.js through firewall\n');
    
    console.log('🔥 WINDOWS FIREWALL COMMAND (Run as Administrator):\n');
    console.log('   netsh advfirewall firewall add rule name="Node.js Server"');
    console.log('   dir=in action=allow protocol=TCP localport=3000\n');
    
    console.log('='.repeat(60));
}

// Export the primary IP for use in server
const primaryIP = addresses.length > 0 ? addresses[0].address : 'localhost';
console.log(`\n✅ Primary IP: ${primaryIP}\n`);

module.exports = { primaryIP, addresses };
