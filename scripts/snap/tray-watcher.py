"""Masaüstünün tepsi hizmetini taklit eder; kaydolan her simgeyi ekrana yazar."""
import dbus, dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

DBusGMainLoop(set_as_default=True)
NAME = "org.kde.StatusNotifierWatcher"


class Watcher(dbus.service.Object):
    @dbus.service.method(NAME, in_signature="s", sender_keyword="sender")
    def RegisterStatusNotifierItem(self, service, sender=None):
        print("TRAY", service, sender, flush=True)

    @dbus.service.method(NAME, in_signature="s")
    def RegisterStatusNotifierHost(self, service):
        pass

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="ss", out_signature="v")
    def Get(self, _iface, prop):
        return {"IsStatusNotifierHostRegistered": dbus.Boolean(True), "ProtocolVersion": dbus.Int32(0)}.get(
            prop, dbus.Array([], signature="s"))

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, _iface):
        return {"IsStatusNotifierHostRegistered": dbus.Boolean(True)}


bus = dbus.SessionBus()
name = dbus.service.BusName(NAME, bus)
Watcher(bus, "/StatusNotifierWatcher")
GLib.MainLoop().run()
