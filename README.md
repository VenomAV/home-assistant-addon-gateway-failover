# Gateway Failover for Home Assistant

When the primary router loses Internet access, this add-on moves Home Assistant's default gateway and DNS to a backup router, such as an LTE modem on the same LAN, and moves them back once the primary has been stable for a while. Only Home Assistant changes route: the rest of the network is left alone.

The repository holds:

- `gateway-failover/`: the add-on;
- `blueprints/automation/gateway_failover.yaml`: an automation blueprint that notifies you about failovers and runs your own actions when Home Assistant changes link.

## Requirements

- Home Assistant OS or a supervised installation.
- A network interface with a static IPv4 address.
- The Mosquitto broker add-on, or any MQTT service known to the Supervisor, with the MQTT integration set up.
- A backup router reachable on the same LAN as the primary one, with its own DHCP server turned off.

## Installation

1. Add this repository to the add-on store: `https://github.com/VenomAV/home-assistant-addon-gateway-failover`.
2. Install **Gateway Failover** and fill in its configuration, as described in its documentation tab.
3. Turn on **Watchdog** and start the add-on.

The add-on starts in observe mode: it probes both links and reports what it sees, but never changes the network. Switch the **Mode** entity to `automatic` once the reports look right.

## Blueprint

Import `blueprints/automation/gateway_failover.yaml` into Home Assistant from its GitHub URL. An automation created from it:

- notifies when Home Assistant moves to the backup link and when it returns;
- notifies when the backup link has been unavailable for a while with the primary working, when a switch fails and when the add-on stops responding;
- reminds you every day while Home Assistant stays on the backup link;
- runs your own actions when moving to the backup and back, for instance to stop and restart an add-on that uploads backups.

Notifications go through an action of your choice: the text is in the `message` variable. Every text can be replaced.

## Development

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
