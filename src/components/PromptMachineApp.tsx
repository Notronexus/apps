"use client";

import React, { useState, useEffect } from "react";
import { Wrench, Plus, Sparkles, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { aiPromptExpander } from "@/ai/flows/ai-prompt-expander";
import { cn } from "@/lib/utils";

interface TabNode {
  id: string;
  name: string;
  content: string;
  children: TabNode[];
  activeChildId?: string;
}

const STORAGE_KEY = "promptmachine-v1";

const createDefaultNode = (name: string): TabNode => ({
  id: Math.random().toString(36).substring(7),
  name,
  content: "",
  children: [],
});

export function PromptMachineApp() {
  const [hierarchy, setHierarchy] = useState<TabNode[]>([]);
  const [activePath, setActivePath] = useState<string[]>([]);
  const [isEditingNames, setIsEditingNames] = useState(false);
  const [isExpanding, setIsExpanding] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  // Load from local storage
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setHierarchy(parsed);
        if (parsed.length > 0) {
          setActivePath([parsed[0].id]);
        }
      } catch (e) {
        console.error("Failed to parse hierarchy", e);
        const initial = [createDefaultNode("Default")];
        setHierarchy(initial);
        setActivePath([initial[0].id]);
      }
    } else {
      const initial = [createDefaultNode("Default")];
      setHierarchy(initial);
      setActivePath([initial[0].id]);
    }
    setIsLoaded(true);
  }, []);

  // Save to local storage
  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hierarchy));
    }
  }, [hierarchy, isLoaded]);

  const findNodeByPath = (path: string[]): TabNode | null => {
    let current: TabNode | null = null;
    let list = hierarchy;

    for (const id of path) {
      current = list.find((node) => node.id === id) || null;
      if (!current) return null;
      list = current.children;
    }
    return current;
  };

  const updateNodeAtCurrentPath = (updates: Partial<TabNode>) => {
    const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
    let list = newHierarchy;
    let current: TabNode | null = null;

    for (const id of activePath) {
      current = list.find((node: TabNode) => node.id === id);
      if (!current) return;
      if (id === activePath[activePath.length - 1]) {
        Object.assign(current, updates);
      }
      list = current.children;
    }
    setHierarchy(newHierarchy);
  };

  const handleAddTabAtLevel = (levelIndex: number) => {
    const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
    const pathUntilLevel = activePath.slice(0, levelIndex);
    
    let list = newHierarchy;
    let parent: TabNode | null = null;

    for (const id of pathUntilLevel) {
      parent = list.find((node: TabNode) => node.id === id);
      if (!parent) return;
      list = parent.children;
    }

    const newNode = createDefaultNode(`New Tab`);
    list.push(newNode);
    
    // Set as active
    const newPath = [...pathUntilLevel, newNode.id];
    setHierarchy(newHierarchy);
    setActivePath(newPath);
  };

  const handleRenameTab = (id: string, newName: string) => {
    const updateRecursively = (nodes: TabNode[]): TabNode[] => {
      return nodes.map(node => {
        if (node.id === id) return { ...node, name: newName };
        if (node.children.length > 0) return { ...node, children: updateRecursively(node.children) };
        return node;
      });
    };
    setHierarchy(updateRecursively(hierarchy));
  };

  const handleDeleteTab = (id: string, path: string[]) => {
    if (confirm("Are you sure you want to delete this tab and all its sub-tabs?")) {
      const parentPath = path.slice(0, -1);
      const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
      
      let list = newHierarchy;
      let parent: TabNode | null = null;

      for (const pId of parentPath) {
        parent = list.find((node: TabNode) => node.id === pId);
        if (!parent) return;
        list = parent.children;
      }

      const index = list.findIndex((n: TabNode) => n.id === id);
      if (index !== -1) {
        list.splice(index, 1);
        setHierarchy(newHierarchy);
        
        // Adjust active path if we deleted something in it
        if (activePath.includes(id)) {
          if (list.length > 0) {
            setActivePath([...parentPath, list[0].id]);
          } else {
            setActivePath(parentPath);
          }
        }
      }
    }
  };

  const handleExpandPrompt = async () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;

    setIsExpanding(true);
    try {
      const expanded = await aiPromptExpander({ briefPromptIdea: currentNode.content });
      updateNodeAtCurrentPath({ content: expanded });
    } catch (error) {
      console.error("Expansion failed", error);
    } finally {
      setIsExpanding(false);
    }
  };

  const currentNode = findNodeByPath(activePath);

  return (
    <div className="flex flex-col h-screen bg-background text-foreground transition-colors duration-300">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 bg-white shadow-sm z-10">
        <h1 className="text-2xl font-headline font-bold text-primary tracking-tight">
          Promptmachine
        </h1>
        <div className="flex items-center gap-2">
          <Button
            variant={isEditingNames ? "default" : "outline"}
            size="icon"
            onClick={() => setIsEditingNames(!isEditingNames)}
            title="Edit Mode"
            className={cn(isEditingNames && "bg-accent hover:bg-accent/90")}
          >
            <Wrench className="w-5 h-5" />
          </Button>
        </div>
      </header>

      {/* Hierarchy Rows */}
      <div className="flex flex-col shadow-inner">
        {activePath.map((_, index) => (
          <TabRow
            key={index}
            level={index}
            hierarchy={hierarchy}
            activePath={activePath}
            setActivePath={setActivePath}
            onAdd={() => handleAddTabAtLevel(index)}
            isEditing={isEditingNames}
            onRename={handleRenameTab}
            onDelete={handleDeleteTab}
          />
        ))}
        {/* Row for children if current node has children OR if we want to show it can have children */}
        <TabRow
          key={activePath.length}
          level={activePath.length}
          hierarchy={hierarchy}
          activePath={activePath}
          setActivePath={setActivePath}
          onAdd={() => handleAddTabAtLevel(activePath.length)}
          isEditing={isEditingNames}
          onRename={handleRenameTab}
          onDelete={handleDeleteTab}
          isPlaceholderRow={true}
        />
      </div>

      {/* Prompt Editor Area */}
      {currentNode && (
        <div className="flex-1 flex flex-col p-6 overflow-hidden">
          <div className="flex-1 bg-white rounded-xl shadow-lg border border-border flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b bg-slate-50">
              <span className="font-headline font-semibold text-slate-700">
                Prompt Editor: <span className="text-accent">{currentNode.name}</span>
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleExpandPrompt}
                  disabled={isExpanding || !currentNode.content}
                  className="flex items-center gap-2 border-accent text-accent hover:bg-accent/5"
                >
                  <Sparkles className={cn("w-4 h-4", isExpanding && "animate-pulse")} />
                  {isExpanding ? "Expanding..." : "AI Expand"}
                </Button>
              </div>
            </div>
            <div className="flex-1 relative">
              <Textarea
                className="w-full h-full p-6 text-lg font-body resize-none border-none focus-visible:ring-0 bg-transparent placeholder:text-slate-300"
                placeholder="Write your prompt idea here..."
                value={currentNode.content}
                onChange={(e) => updateNodeAtCurrentPath({ content: e.target.value })}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface TabRowProps {
  level: number;
  hierarchy: TabNode[];
  activePath: string[];
  setActivePath: React.Dispatch<React.SetStateAction<string[]>>;
  onAdd: () => void;
  isEditing: boolean;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string, path: string[]) => void;
  isPlaceholderRow?: boolean;
}

function TabRow({
  level,
  hierarchy,
  activePath,
  setActivePath,
  onAdd,
  isEditing,
  onRename,
  onDelete,
  isPlaceholderRow = false,
}: TabRowProps) {
  // Find the list of tabs to show at this level
  let tabsToShow: TabNode[] = [];
  if (level === 0) {
    tabsToShow = hierarchy;
  } else {
    let current: TabNode | null = null;
    let list = hierarchy;
    for (let i = 0; i < level; i++) {
      current = list.find((n) => n.id === activePath[i]) || null;
      if (!current) break;
      list = current.children;
    }
    tabsToShow = list;
  }

  // If this is a placeholder row and there are no tabs, and the previous level exists, it's valid
  if (isPlaceholderRow && tabsToShow.length === 0 && level > 0 && level === activePath.length) {
    // Only show the plus button in a placeholder row if the parent is selected
  } else if (isPlaceholderRow) {
    return null;
  }

  return (
    <div className="flex items-center bg-white border-b overflow-x-auto whitespace-nowrap scrollbar-hide px-4 min-h-[50px]">
      <div className="flex items-center gap-1">
        {tabsToShow.map((tab) => {
          const isActive = activePath[level] === tab.id;
          return (
            <div key={tab.id} className="relative group flex items-center">
              <Button
                variant={isActive ? "default" : "ghost"}
                size="sm"
                onClick={() => {
                  const newPath = [...activePath.slice(0, level), tab.id];
                  setActivePath(newPath);
                }}
                className={cn(
                  "rounded-none h-[50px] px-6 text-sm font-medium border-b-2 transition-all duration-200",
                  isActive
                    ? "bg-accent/5 text-accent border-accent hover:bg-accent/10"
                    : "border-transparent hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                )}
              >
                {isEditing ? (
                  <input
                    className="bg-transparent outline-none border-b border-accent w-24"
                    value={tab.name}
                    autoFocus
                    onChange={(e) => onRename(tab.id, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span>{tab.name}</span>
                )}
              </Button>
              {isEditing && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(tab.id, [...activePath.slice(0, level), tab.id]);
                  }}
                  className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity z-20"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="icon"
          onClick={onAdd}
          className="h-[50px] w-[50px] rounded-none text-slate-400 hover:text-primary hover:bg-slate-50"
        >
          <Plus className="w-5 h-5" />
        </Button>
      </div>
    </div>
  );
}
