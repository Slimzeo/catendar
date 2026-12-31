//go:build darwin && cgo

#import <Cocoa/Cocoa.h>
#import "_cgo_export.h"

int catendarLowPowerMode(void) {
    @autoreleasepool {
        if (@available(macOS 12.0, *)) {
            // One process-lifetime observer, even if the web view reloads.
            static dispatch_once_t once;
            dispatch_once(&once, ^{
                [[NSNotificationCenter defaultCenter]
                    addObserverForName:NSProcessInfoPowerStateDidChangeNotification
                    object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
                        catendarPowerModeChanged(NSProcessInfo.processInfo.lowPowerModeEnabled);
                    }];
            });
            return NSProcessInfo.processInfo.lowPowerModeEnabled;
        }
        return 0;
    }
}

// The existing App, Edit and Window menus belong to Wails and AppKit.
@interface CatendarMenuActions : NSObject <NSMenuItemValidation>
@end

@implementation CatendarMenuActions
- (void)performCommand:(NSMenuItem *)item {
    catendarPerformMenuCommand((char *)item.identifier.UTF8String);
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return [item.representedObject boolValue];
}
@end

static CatendarMenuActions *target;
static NSMenu *installedBar;
static NSMutableDictionary<NSString *, NSMenuItem *> *commands;

static NSMenuItem *command(NSString *identifier, NSString *shortcut) {
    NSMenuItem *item = [[[NSMenuItem alloc] initWithTitle:@"" action:@selector(performCommand:) keyEquivalent:shortcut] autorelease];
    item.identifier = identifier;
    item.target = target;
    item.enabled = NO;
    commands[identifier] = item;
    return item;
}

static NSMenu *insertMenu(NSMenu *bar, NSString *title, NSInteger index) {
    NSMenuItem *entry = [bar insertItemWithTitle:title action:nil keyEquivalent:@"" atIndex:index];
    NSMenu *submenu = [[[NSMenu alloc] initWithTitle:title] autorelease];
    submenu.autoenablesItems = NO;
    entry.submenu = submenu;
    return submenu;
}

static BOOL installCommands(NSMenu *bar) {
    if (!bar || bar.numberOfItems == 0) return NO;
    if (bar == installedBar) return YES;
    NSMenu *app = [bar itemAtIndex:0].submenu;
    NSMenu *window = NSApp.windowsMenu ?: [bar itemWithTitle:@"Window"].submenu;
    if (!app || !window || [bar indexOfItemWithSubmenu:window] < 1) return NO;

    if (!target) target = [CatendarMenuActions new];
    [commands release];
    commands = [NSMutableDictionary new];

    NSInteger hideIndex = [app indexOfItemWithTarget:nil andAction:@selector(hide:)];
    NSInteger settingsIndex = hideIndex == -1 ? 0 : hideIndex;
    [app insertItem:command(@"settings", @",") atIndex:settingsIndex];
    [app insertItem:[NSMenuItem separatorItem] atIndex:settingsIndex + 1];

    NSMenu *tasks = insertMenu(bar, @"Tasks", 1);
    [tasks addItem:command(@"create", @"")];
    [tasks addItem:[NSMenuItem separatorItem]];
    [tasks addItem:command(@"organize", @"")];
    [tasks addItem:command(@"ai-sync", @"")];
    [tasks addItem:[NSMenuItem separatorItem]];
    [tasks addItem:command(@"trash", @"")];

    NSMenu *view = insertMenu(bar, @"View", [bar indexOfItemWithSubmenu:window]);
    for (NSString *mode in @[@"board", @"graph", @"month"]) {
        [view addItem:command(mode, @"")];
    }
    [view addItem:[NSMenuItem separatorItem]];
    [view addItem:command(@"today", @"")];
    [view addItem:[NSMenuItem separatorItem]];
    [view addItem:command(@"show-time", @"")];
    [view addItem:command(@"theme", @"")];

    [window insertItem:command(@"pin", @"") atIndex:0];
    [window insertItem:[NSMenuItem separatorItem] atIndex:1];
    installedBar = bar;
    return YES;
}

int catendarUpdateMenu(const char *json) {
    @autoreleasepool {
        NSData *data = [[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding];
        NSDictionary *state = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
        if (![state isKindOfClass:[NSDictionary class]]) return NO;
        for (NSDictionary *item in state.allValues) {
            if (![item isKindOfClass:[NSDictionary class]] ||
                ![item[@"label"] isKindOfClass:[NSString class]] ||
                ![item[@"enabled"] isKindOfClass:[NSNumber class]] ||
                ![item[@"checked"] isKindOfClass:[NSNumber class]]) return NO;
        }
        __block BOOL installed = NO;
        void (^apply)(void) = ^{
            if (!installCommands(NSApp.mainMenu)) return;
            for (NSString *key in commands) {
                NSMenuItem *item = commands[key];
                NSDictionary *entry = state[key];
                item.title = entry[@"label"] ?: @"";
                item.representedObject = entry[@"enabled"];
                item.enabled = [item.representedObject boolValue];
                item.state = [entry[@"checked"] boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
            }
            installed = YES;
        };
        if (NSThread.isMainThread) apply();
        else dispatch_sync(dispatch_get_main_queue(), apply);
        return installed;
    }
}
