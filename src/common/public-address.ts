import { BlockList, isIPv4 } from 'node:net';

// IPv4 ranges that never belong to a public website.
const PRIVATE_IPV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // this machine
  ['10.0.0.0', 8], // private network
  ['100.64.0.0', 10], // shared by internet providers
  ['127.0.0.0', 8], // localhost
  ['169.254.0.0', 16], // link-local, including AWS's metadata addresses
  ['172.16.0.0', 12], // private network
  ['192.0.0.0', 24], // protocol use
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // old IPv6 relays
  ['192.168.0.0', 16], // private network
  ['198.18.0.0', 15], // network testing
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
] as const) {
  PRIVATE_IPV4.addSubnet(network, prefix);
}

// All public IPv6 addresses are in this one range...
const PUBLIC_IPV6 = new BlockList();
PUBLIC_IPV6.addSubnet('2000::', 3, 'ipv6');

// ...except these, some of which can hide an IPv4 address.
const SPECIAL_IPV6 = new BlockList();
SPECIAL_IPV6.addSubnet('2001::', 23, 'ipv6'); // protocol use, Teredo
SPECIAL_IPV6.addSubnet('2001:db8::', 32, 'ipv6'); // documentation
SPECIAL_IPV6.addSubnet('2002::', 16, 'ipv6'); // 6to4
SPECIAL_IPV6.addSubnet('3fff::', 20, 'ipv6'); // documentation

/** Whether an IP address is on the public internet. */
export function isPublicAddress(ip: string): boolean {
  if (isIPv4(ip)) {
    return !PRIVATE_IPV4.check(ip);
  }
  return PUBLIC_IPV6.check(ip, 'ipv6') && !SPECIAL_IPV6.check(ip, 'ipv6');
}
