# Gateway Failover

The add-on probes Internet access through each router and moves the host's default gateway and DNS between two profiles through the Supervisor network API.

## How it decides

- The primary link is probed every 30 seconds. The backup link every 5 minutes, and every 30 seconds while the primary is failing or Home Assistant is on the backup.
- A link is down only when all its probe targets fail. Each probe is a TCP connection, with a 5 second timeout.
- Home Assistant moves to the backup after the primary has been down for 2 minutes, if the backup is up.
- It returns after the primary has been up for 5 minutes.
- With both links down it stays on, or returns at once to, the primary.

Probes reach their targets through the router of their link, whatever the active profile, by means of a routing rule for each target. All the host's traffic to a probe target therefore always goes through that link.

## Configuration

```yaml
interface: enp0s18
address:
  - 192.168.1.3/24
primary:
  gateway: 192.168.1.1
  nameservers:
    - 192.168.1.1
  probes:
    - address: 1.0.0.1
      port: 443
    - address: 8.8.4.4
      port: 443
backup:
  gateway: 192.168.1.16
  nameservers:
    - 1.1.1.1
    - 9.9.9.9
  probes:
    - address: 149.112.112.112
      port: 443
    - address: 208.67.220.220
      port: 443
```

- `interface`: the host interface, as listed in **Settings > System > Network**. It must use a static IPv4 address.
- `address`: the interface's IPv4 addresses with prefix length, the same in both profiles.
- `primary` and `backup`: the profile of each link.
  - `gateway`: the router's LAN address.
  - `nameservers`: the DNS servers to use on that link.
  - `probes`: two or three public addresses and ports that accept TCP connections.

Every probe target must differ between the two links and from every gateway and nameserver.

The add-on always sends whole profiles. It recognises the active link only when the interface's method, addresses, gateway and nameservers match one of them.

## Modes

The **Mode** entity selects how the add-on behaves. The choice survives restarts.

- `observe`: probes and reports, never changes the network. The default after installation.
- `automatic`: moves between the links as described above.
- `force-primary` and `force-backup`: keep the given link whatever the probes say.

## Entities

The add-on publishes a **Gateway Failover** device through MQTT discovery:

- **Active link**: `primary`, `backup` or `unknown` when the interface matches neither profile;
- **Primary link** and **Backup link**: whether each link reaches the Internet;
- **Problem**: `none`, `switch_failure` (with the link and the error as attributes) or `unexpected_gateway`;
- **Mode**: the mode selector.

The entities become unavailable when the add-on stops.

## Problems

- A gateway that matches neither profile is reported. Outside observe mode it is replaced with the profile the add-on wants.
- A failed switch is reported and retried at the next cycle.
- While the Supervisor does not answer, the add-on skips its cycles.
